import '@tanstack/react-start/server-only'
import { and, eq, sql } from 'drizzle-orm'
import type { StockDocListQuery } from '~/lib/contracts/inventory'
import { STOCK_DOC_PAGE_SIZE } from '~/lib/contracts/inventory'
import { cmpQty, normalizeQty, parseQty, subMoney, toMoney, type Qty } from '~/lib/kernel'
import { runtimeIdGenerator as idGen } from '~/lib/runtime-id'
import { getSkuProductTypes } from '~/modules/catalog/public'
import { getOutletTimezone, requireActorPermission, type IdentityAuthActor } from '~/modules/identity/public'
import { uuidList, withTenant, withTenantReadOnly, type TenantTx } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { nowIsoFrom } from '~/server/service-deps'
import { ZERO_QTY } from '../domain/costing'
import { productionUnitCost } from '../domain/production'
import { auditInventoryEvent } from './audit'
import { draftDocNo, nextDocNo } from './doc-no'
import { outletBusinessDateNow } from './gr-context.repo'
import { applyMovements, balanceKeyOf, lockStockBalances, type MovementIntent } from './ledger.service'
import { assertNoMenuSkus } from './menu-sku-guard'
import { assertOutletInScope, scopeOf } from './outlet-scope'
import { loadInventoryEnabledAt } from './sale-stock.repo'
import { productionBomItem, productionOrder, productionOrderLine } from './schema'
import { fail, loadSkuLabels, loadSkuNames, previewInRollback, updateLineMoney } from './stock-doc-common'
import { lineSkuMatch, searchPattern, type PagedRows } from './stock-doc-list'
import { resolveDocDateWindow } from './stock-doc-window'
import { resolveStockMinus } from './stock-flags.service'
import { assertNoOpenStocktake } from './stocktake-guard'

export interface ProductionLineInput {
  readonly skuId: string
  readonly qty: string
  readonly stdQty?: string | null
}

export interface ProductionDraftInput {
  readonly id?: string
  readonly outletId: string
  readonly bomId?: string | null
  readonly outputSkuId: string
  readonly outputQty: string
  readonly stdYieldQty?: string | null
  readonly note?: string | null
  readonly lines: readonly ProductionLineInput[]
}

export interface ProductionListRow {
  readonly id: string
  readonly docNo: string
  readonly status: 'DRAFT' | 'POSTED' | 'CANCELED'
  readonly outletId: string
  readonly businessDate: string
  readonly outputSkuCode: string
  readonly outputName: string
  readonly baseUomCode: string
  readonly outputQty: string
  readonly lineCount: number
}

export interface ProductionDetailLine {
  readonly id: string
  readonly lineNo: number
  readonly skuId: string
  readonly skuCode: string
  readonly productName: string
  readonly baseUomCode: string
  readonly qty: string
  readonly stdQty: string | null
  /** Current recipe quantity of this ingredient per standard yield; null when the recipe no longer has it. */
  readonly recipeQty: string | null
  /** Null without `inventory.view_cost` or before posting. */
  readonly valueDelta: number | null
}

export interface ProductionDetail {
  readonly id: string
  readonly docNo: string
  readonly status: 'DRAFT' | 'POSTED' | 'CANCELED'
  readonly cancelReason: string | null
  readonly outletId: string
  readonly businessDate: string
  readonly bomId: string | null
  readonly outputSkuId: string
  readonly outputSkuCode: string
  readonly outputName: string
  readonly baseUomCode: string
  readonly outputQty: string
  readonly stdYieldQty: string | null
  readonly note: string | null
  /** Null without `inventory.view_cost` or before posting. */
  readonly totalInputValue: number | null
  /** Display only: total value / output quantity, whole rupiah; same visibility as `totalInputValue`. */
  readonly unitCost: number | null
  readonly lines: readonly ProductionDetailLine[]
}

export interface ProductionPostLineResult {
  readonly lineId: string
  readonly lineNo: number
  /** Negative value that left stock; null without `inventory.view_cost`. */
  readonly valueDelta: number | null
}

export interface ProductionPostResult {
  readonly id: string
  readonly docNo: string
  readonly totalInputValue: number | null
  /** Display-only unit cost of the output (whole rupiah). */
  readonly unitCost: number | null
  readonly lines: readonly ProductionPostLineResult[]
  readonly applied: boolean
}

export interface AdjustableProductionOrder {
  readonly id: string
  readonly docNo: string
  readonly businessDate: string
  readonly outputSkuCode: string
  readonly outputName: string
}

async function normalizeProductionInput(
  tx: TenantTx,
  tenantId: string,
  input: ProductionDraftInput,
): Promise<{
  outputQty: Qty
  stdYield: Qty | null
  lines: Array<{ skuId: string; qty: Qty; stdQty: Qty | null }>
}> {
  if (input.lines.length === 0) fail('admin.stock.err.docNeedsLine')
  const outputQty = parseQty(input.outputQty)
  if (cmpQty(outputQty, ZERO_QTY) <= 0) fail('admin.stock.err.qtyPositive')
  const stdYield = input.stdYieldQty ? parseQty(input.stdYieldQty) : null
  if (stdYield !== null && cmpQty(stdYield, ZERO_QTY) <= 0) fail('admin.stock.err.qtyPositive')

  const seen = new Set<string>()
  const lines: Array<{ skuId: string; qty: Qty; stdQty: Qty | null }> = []
  for (const line of input.lines) {
    if (line.skuId === input.outputSkuId) fail('admin.stock.err.productionOutputInLines')
    if (seen.has(line.skuId)) fail('admin.stock.err.productionDuplicateLine')
    seen.add(line.skuId)
    const qty = parseQty(line.qty)
    if (cmpQty(qty, ZERO_QTY) <= 0) fail('admin.stock.err.qtyPositive')
    const stdQty = line.stdQty ? parseQty(line.stdQty) : null
    if (stdQty !== null && cmpQty(stdQty, ZERO_QTY) <= 0) fail('admin.stock.err.qtyPositive')
    lines.push({ skuId: line.skuId, qty, stdQty })
  }

  const allSkuIds = [input.outputSkuId, ...lines.map((l) => l.skuId)]
  const types = await getSkuProductTypes(tx, tenantId, allSkuIds)
  for (const skuId of allSkuIds) {
    const meta = types.get(skuId)
    if (!meta || meta.productType === 'MENU_FNB' || !meta.trackStock) {
      fail('admin.stock.err.skuInvalid')
    }
  }

  if (input.bomId) {
    const bomRes = await tx.execute<{ output_sku_id: string }>(sql`
      SELECT output_sku_id FROM production_bom
      WHERE tenant_id = ${tenantId}::uuid AND id = ${input.bomId}::uuid`)
    const bom = bomRes.rows[0]
    if (!bom) fail('admin.stock.err.bomNotFound')
    if (bom.output_sku_id !== input.outputSkuId) fail('admin.stock.err.productionBomMismatch')
  }

  return { outputQty, stdYield, lines }
}

export async function saveProductionDraft(
  actor: IdentityAuthActor,
  input: ProductionDraftInput,
): Promise<{ id: string; docNo: string }> {
  return withTenant(actor.tenantId, async (tx) => {
    requireActorPermission(actor, 'inventory.manage', { outletId: input.outletId })
    const enabledAt = await loadInventoryEnabledAt(tx, actor.tenantId, input.outletId)
    if (!enabledAt) throw new AppError('VALIDATION_FAILED', 'admin.stock.trackingNotEnabled')

    const norm = await normalizeProductionInput(tx, actor.tenantId, input)
    const nowIso = new Date().toISOString()
    const bd = await outletBusinessDateNow(tx, actor.tenantId, input.outletId, nowIso)
    const note = input.note?.trim() || null
    const bomId = input.bomId ?? null
    const stdYieldQty = norm.stdYield ? normalizeQty(norm.stdYield) : null
    const outputQty = normalizeQty(norm.outputQty)

    let id = input.id
    let docNo: string
    if (id) {
      const existing = await tx.execute<{ id: string; outlet_id: string; status: string; doc_no: string }>(sql`
        SELECT id, outlet_id, status, doc_no FROM production_order
        WHERE tenant_id = ${actor.tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`)
      const row = existing.rows[0]
      if (!row) fail('admin.stock.err.docNotFound')
      if (row.status !== 'DRAFT') fail('admin.stock.err.docAlreadyPosted')
      if (row.outlet_id !== input.outletId) fail('admin.stock.err.outletInvalid')
      docNo = row.doc_no
      await tx
        .delete(productionOrderLine)
        .where(and(eq(productionOrderLine.tenantId, actor.tenantId), eq(productionOrderLine.productionOrderId, id)))
      await tx
        .update(productionOrder)
        .set({ bomId, outputSkuId: input.outputSkuId, stdYieldQty, outputQty, note, businessDate: bd, updatedAt: nowIso })
        .where(and(eq(productionOrder.tenantId, actor.tenantId), eq(productionOrder.id, id)))
    } else {
      id = idGen.newId()
      docNo = draftDocNo()
      await tx.insert(productionOrder).values({
        id,
        tenantId: actor.tenantId,
        outletId: input.outletId,
        outletTimezone: await getOutletTimezone(tx, actor.tenantId, input.outletId),
        docNo,
        status: 'DRAFT',
        businessDate: bd,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: actor.appUserId,
        postedAt: null,
        postedBy: null,
        note,
        bomId,
        outputSkuId: input.outputSkuId,
        stdYieldQty,
        outputQty,
        totalInputValue: null,
      })
    }

    await tx.insert(productionOrderLine).values(
      norm.lines.map((l, idx) => ({
        id: idGen.newId(),
        tenantId: actor.tenantId,
        productionOrderId: id!,
        lineNo: idx + 1,
        skuId: l.skuId,
        stdQty: l.stdQty ? normalizeQty(l.stdQty) : null,
        qty: normalizeQty(l.qty),
        valueDelta: null,
      })),
    )

    return { id, docNo }
  })
}

async function postProductionCore(
  tx: TenantTx,
  actor: IdentityAuthActor,
  id: string,
): Promise<ProductionPostResult> {
  const canViewCost = actor.permissions.has('inventory.view_cost')
  const headRes = await tx.execute<{
    id: string
    outlet_id: string
    doc_no: string
    status: string
    output_sku_id: string
    output_qty: string
    total_input_value: string | number | null
  }>(sql`
    SELECT id, outlet_id, doc_no, status, output_sku_id, output_qty::text AS output_qty, total_input_value
    FROM production_order WHERE tenant_id = ${actor.tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`)
  const header = headRes.rows[0]
  if (!header) fail('admin.stock.err.docNotFound')
  requireActorPermission(actor, 'inventory.manage', { outletId: header.outlet_id })

  const storedLines = await tx
    .select()
    .from(productionOrderLine)
    .where(and(eq(productionOrderLine.tenantId, actor.tenantId), eq(productionOrderLine.productionOrderId, id)))
    .orderBy(productionOrderLine.lineNo)
  const outputQty = parseQty(header.output_qty)

  if (header.status === 'POSTED') {
    const total = header.total_input_value === null ? null : Number(header.total_input_value)
    return {
      id: header.id,
      docNo: header.doc_no,
      totalInputValue: canViewCost ? total : null,
      unitCost: canViewCost && total !== null ? productionUnitCost(toMoney(total), outputQty) : null,
      lines: storedLines.map((l) => ({
        lineId: l.id,
        lineNo: l.lineNo,
        valueDelta: canViewCost ? l.valueDelta : null,
      })),
      applied: false,
    }
  }
  if (header.status !== 'DRAFT') fail('admin.stock.err.productionNotDraft')

  const enabledAt = await loadInventoryEnabledAt(tx, actor.tenantId, header.outlet_id)
  if (!enabledAt) throw new AppError('VALIDATION_FAILED', 'admin.stock.trackingNotEnabled')
  if (storedLines.length === 0) fail('admin.stock.err.emptyDocNotPostable')

  const allSkuIds = [header.output_sku_id, ...storedLines.map((l) => l.skuId)]
  // Product types may have changed since the draft was saved.
  const types = await getSkuProductTypes(tx, actor.tenantId, allSkuIds)
  for (const skuId of allSkuIds) {
    const meta = types.get(skuId)
    if (!meta || meta.productType === 'MENU_FNB' || !meta.trackStock) fail('admin.stock.err.skuInvalid')
  }
  await assertNoMenuSkus(tx, actor.tenantId, allSkuIds)
  await assertNoOpenStocktake(tx, actor.tenantId, header.outlet_id, allSkuIds)
  const balances = await lockStockBalances(
    tx,
    actor.tenantId,
    allSkuIds.map((skuId) => ({ outletId: header.outlet_id, skuId })),
  )
  const labels = await loadSkuLabels(tx, actor.tenantId, allSkuIds)

  // Every ingredient must be fully covered and carry a known cost (BR-STK-056).
  for (const line of storedLines) {
    const bal = balances.get(balanceKeyOf(header.outlet_id, line.skuId))!
    const item = labels.get(line.skuId) ?? line.skuId
    if (bal.costUnknown) {
      throw new AppError('VALIDATION_FAILED', 'admin.stock.err.productionCostUnknown', { params: { item } })
    }
    if (cmpQty(bal.qty, parseQty(line.qty)) < 0) {
      throw new AppError('VALIDATION_FAILED', 'admin.stock.err.insufficientStock', {
        params: { item, available: normalizeQty(bal.qty) },
      })
    }
  }

  const nowIso = new Date().toISOString()
  const bd = await outletBusinessDateNow(tx, actor.tenantId, header.outlet_id, nowIso)
  const docNo = await nextDocNo(tx, { tenantId: actor.tenantId, outletId: header.outlet_id, kind: 'PRD', businessDate: bd })
  const ctx = { tenantId: actor.tenantId, actorId: actor.appUserId, processedAt: nowIso }

  const outIntents: MovementIntent[] = storedLines.map((line) => ({
    outletId: header.outlet_id,
    skuId: line.skuId,
    kind: 'OUT',
    qty: parseQty(line.qty),
    movementType: 'PRODUCTION_CONSUME',
    sourceType: 'PRODUCTION_LINE',
    sourceId: line.id,
    occurredAt: nowIso,
    businessDate: bd,
    order: line.lineNo,
  }))
  const outApplied = await applyMovements(tx, ctx, outIntents)
  const deltaBySource = new Map(outApplied.applied.map((m) => [m.sourceId, m.valueDelta]))
  const outcomes = storedLines.map((line) => ({
    lineId: line.id,
    lineNo: line.lineNo,
    valueDelta: deltaBySource.get(line.id) ?? toMoney(0),
  }))
  // OUT value deltas are <= 0; the output receives their absolute sum.
  const totalInputValue = outcomes.reduce((acc, o) => subMoney(acc, o.valueDelta), toMoney(0))

  // Output enters at the total ingredient value; a total of 0 is a known free price, not unknown cost.
  await applyMovements(tx, ctx, [
    {
      outletId: header.outlet_id,
      skuId: header.output_sku_id,
      kind: 'IN',
      qty: outputQty,
      valueIn: totalInputValue,
      costBasisHint: 'DECLARED',
      declaredFree: Number(totalInputValue) === 0,
      movementType: 'PRODUCTION_OUTPUT',
      sourceType: 'PRODUCTION_OUTPUT',
      sourceId: header.id,
      occurredAt: nowIso,
      businessDate: bd,
      order: storedLines.length + 1,
    },
  ])

  await updateLineMoney(
    tx,
    actor.tenantId,
    'production_order_line',
    ['value_delta'],
    outcomes.map((o) => ({ id: o.lineId, values: [o.valueDelta] })),
  )
  await tx
    .update(productionOrder)
    .set({
      status: 'POSTED',
      docNo,
      businessDate: bd,
      postedAt: nowIso,
      postedBy: actor.appUserId,
      totalInputValue,
      updatedAt: nowIso,
    })
    .where(and(eq(productionOrder.tenantId, actor.tenantId), eq(productionOrder.id, id)))

  await resolveStockMinus(tx, { tenantId: actor.tenantId, outletId: header.outlet_id, skuIds: allSkuIds })

  await auditInventoryEvent(tx, {
    action: 'production_order.posted',
    entityType: 'production_order',
    entityId: id,
    entityLabel: docNo,
    outletId: header.outlet_id,
    actorUserId: actor.appUserId,
    afterData: {
      doc_no: docNo,
      output_sku_id: header.output_sku_id,
      output_qty: normalizeQty(outputQty),
      line_count: storedLines.length,
      total_input_value: totalInputValue,
    },
  })

  return {
    id,
    docNo,
    totalInputValue: canViewCost ? totalInputValue : null,
    unitCost: canViewCost ? productionUnitCost(totalInputValue, outputQty) : null,
    lines: outcomes.map((o) => ({
      lineId: o.lineId,
      lineNo: o.lineNo,
      valueDelta: canViewCost ? o.valueDelta : null,
    })),
    applied: true,
  }
}

export async function postProductionOrder(actor: IdentityAuthActor, id: string): Promise<ProductionPostResult> {
  return withTenant(actor.tenantId, (tx) => postProductionCore(tx, actor, id))
}

export async function previewProductionOrder(actor: IdentityAuthActor, id: string): Promise<ProductionPostResult> {
  return previewInRollback(actor.tenantId, (tx) => postProductionCore(tx, actor, id))
}

export async function listProductionOrderPage(
  actor: IdentityAuthActor,
  query: StockDocListQuery,
  deps?: { nowIso?: () => string },
): Promise<PagedRows<ProductionListRow>> {
  requireActorPermission(actor, 'inventory.manage', query.outletId ? { outletId: query.outletId } : undefined)
  const scope = scopeOf(actor)
  if (query.outletId) assertOutletInScope(scope, query.outletId)
  if (scope !== null && scope.length === 0) return { rows: [], total: 0 }
  const pattern = searchPattern(query.q)
  const page = query.page ?? 1

  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const listWindow = await resolveDocDateWindow(tx, actor.tenantId, scope, query, nowIsoFrom(deps))
    const rows = await tx.execute<{
      id: string
      doc_no: string
      status: string
      outlet_id: string
      business_date: string
      output_sku_code: string
      output_name: string
      base_uom_code: string
      output_qty: string
      line_count: number
      total: number
    }>(sql`
      SELECT
        o.id,
        o.doc_no,
        o.status,
        o.outlet_id,
        o.business_date::text AS business_date,
        s.sku_code AS output_sku_code,
        p.name AS output_name,
        u.code AS base_uom_code,
        o.output_qty::text AS output_qty,
        (SELECT count(*)::int FROM production_order_line l WHERE l.tenant_id = o.tenant_id AND l.production_order_id = o.id) AS line_count,
        count(*) OVER ()::int AS total
      FROM production_order o
      JOIN sku s ON s.tenant_id = o.tenant_id AND s.id = o.output_sku_id
      JOIN product p ON p.tenant_id = s.tenant_id AND p.id = s.product_id
      JOIN uom u ON u.tenant_id = p.tenant_id AND u.id = p.base_uom_id
      WHERE o.tenant_id = ${actor.tenantId}::uuid
        ${scope === null ? sql`` : sql`AND o.outlet_id IN (${uuidList(scope)})`}
        ${query.outletId ? sql`AND o.outlet_id = ${query.outletId}::uuid` : sql``}
        ${query.status ? sql`AND o.status = ${query.status}` : sql``}
        AND o.business_date >= ${listWindow.dateFrom}::date
        AND o.business_date <= ${listWindow.dateTo}::date
        ${
          pattern
            ? sql`AND (o.doc_no ILIKE ${pattern} ESCAPE '\\' OR p.name ILIKE ${pattern} ESCAPE '\\' OR s.sku_code ILIKE ${pattern} ESCAPE '\\' OR ${lineSkuMatch('production_order_line', 'production_order_id', sql`o.id`, sql`o.tenant_id`, pattern)})`
            : sql``
        }
      ORDER BY o.business_date DESC, o.doc_no DESC, o.id DESC
      LIMIT ${STOCK_DOC_PAGE_SIZE} OFFSET ${(page - 1) * STOCK_DOC_PAGE_SIZE}
    `)
    return {
      rows: rows.rows.map((r) => ({
        id: r.id,
        docNo: r.doc_no,
        status: r.status as ProductionListRow['status'],
        outletId: r.outlet_id,
        businessDate: r.business_date,
        outputSkuCode: r.output_sku_code,
        outputName: r.output_name,
        baseUomCode: r.base_uom_code,
        outputQty: normalizeQty(parseQty(r.output_qty)),
        lineCount: Number(r.line_count),
      })),
      total: Number(rows.rows[0]?.total ?? 0),
      window: listWindow,
    }
  })
}

export async function getProductionOrder(actor: IdentityAuthActor, id: string): Promise<ProductionDetail> {
  const canViewCost = actor.permissions.has('inventory.view_cost')
  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const heads = await tx
      .select({
        id: productionOrder.id,
        docNo: productionOrder.docNo,
        status: productionOrder.status,
        cancelReason: productionOrder.cancelReason,
        outletId: productionOrder.outletId,
        businessDate: productionOrder.businessDate,
        bomId: productionOrder.bomId,
        outputSkuId: productionOrder.outputSkuId,
        outputQty: productionOrder.outputQty,
        stdYieldQty: productionOrder.stdYieldQty,
        note: productionOrder.note,
        totalInputValue: productionOrder.totalInputValue,
      })
      .from(productionOrder)
      .where(and(eq(productionOrder.tenantId, actor.tenantId), eq(productionOrder.id, id)))
    const h = heads[0]
    if (!h) fail('admin.stock.err.docNotFound')
    requireActorPermission(actor, 'inventory.manage', { outletId: h.outletId })

    const lines = await tx
      .select()
      .from(productionOrderLine)
      .where(and(eq(productionOrderLine.tenantId, actor.tenantId), eq(productionOrderLine.productionOrderId, id)))
      .orderBy(productionOrderLine.lineNo)

    // The recipe's own quantities: the form rescales from them, because a rounded stored standard cannot be inverted.
    const recipeItems = h.bomId
      ? await tx
          .select({ skuId: productionBomItem.ingredientSkuId, qty: productionBomItem.qty })
          .from(productionBomItem)
          .where(and(eq(productionBomItem.tenantId, actor.tenantId), eq(productionBomItem.bomId, h.bomId)))
      : []
    const recipeQtyBySkuId = new Map(recipeItems.map((i) => [i.skuId, normalizeQty(parseQty(i.qty))]))

    const meta = await loadSkuNames(tx, actor.tenantId, [h.outputSkuId, ...lines.map((l) => l.skuId)])
    const outMeta = meta.get(h.outputSkuId)
    const showCost = canViewCost && h.status === 'POSTED' && h.totalInputValue !== null

    return {
      id: h.id,
      docNo: h.docNo,
      status: h.status as ProductionDetail['status'],
      cancelReason: h.cancelReason,
      outletId: h.outletId,
      businessDate: h.businessDate,
      bomId: h.bomId,
      outputSkuId: h.outputSkuId,
      outputSkuCode: outMeta?.skuCode ?? '',
      outputName: outMeta?.productName ?? '',
      baseUomCode: outMeta?.baseUomCode ?? '',
      outputQty: normalizeQty(parseQty(h.outputQty)),
      stdYieldQty: h.stdYieldQty ? normalizeQty(parseQty(h.stdYieldQty)) : null,
      note: h.note,
      totalInputValue: showCost ? h.totalInputValue : null,
      unitCost: showCost ? productionUnitCost(toMoney(h.totalInputValue!), parseQty(h.outputQty)) : null,
      lines: lines.map((l) => {
        const m = meta.get(l.skuId)
        return {
          id: l.id,
          lineNo: l.lineNo,
          skuId: l.skuId,
          skuCode: m?.skuCode ?? '',
          productName: m?.productName ?? '',
          baseUomCode: m?.baseUomCode ?? '',
          qty: normalizeQty(parseQty(l.qty)),
          stdQty: l.stdQty ? normalizeQty(parseQty(l.stdQty)) : null,
          recipeQty: recipeQtyBySkuId.get(l.skuId) ?? null,
          valueDelta: showCost ? l.valueDelta : null,
        }
      }),
    }
  })
}

/** The 100 newest POSTED production documents of an outlet, for the production-correction picker (BR-STK-057). */
export async function listAdjustableProductionOrders(
  actor: IdentityAuthActor,
  outletId: string,
): Promise<AdjustableProductionOrder[]> {
  requireActorPermission(actor, 'inventory.stock_adjust', { outletId })
  assertOutletInScope(scopeOf(actor), outletId)
  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const res = await tx.execute<{
      id: string
      doc_no: string
      business_date: string
      sku_code: string
      product_name: string
    }>(sql`
      SELECT o.id, o.doc_no, o.business_date::text AS business_date, s.sku_code, p.name AS product_name
      FROM production_order o
      JOIN sku s ON s.tenant_id = o.tenant_id AND s.id = o.output_sku_id
      JOIN product p ON p.tenant_id = s.tenant_id AND p.id = s.product_id
      WHERE o.tenant_id = ${actor.tenantId}::uuid AND o.outlet_id = ${outletId}::uuid AND o.status = 'POSTED'
      ORDER BY o.business_date DESC, o.doc_no DESC
      LIMIT 100`)
    return res.rows.map((r) => ({
      id: r.id,
      docNo: r.doc_no,
      businessDate: r.business_date,
      outputSkuCode: r.sku_code,
      outputName: r.product_name,
    }))
  })
}
