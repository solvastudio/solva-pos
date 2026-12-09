import '@tanstack/react-start/server-only'
import { and, desc, eq, gte, inArray, lte, or, sql } from 'drizzle-orm'
import { STOCK_DOC_PAGE_SIZE, type StockDocListQuery } from '~/lib/contracts/inventory'
import { lineSkuMatch, searchPattern, type PagedRows } from './stock-doc-list'
import { resolveDocDateWindow } from './stock-doc-window'
import { addMoney, addQty, cmpQty, isUuid, mulQty, negQty, normalizeQty, parseQty, toMoney, type Qty } from '~/lib/kernel'
import { runtimeIdGenerator as idGen } from '~/lib/runtime-id'
import { getRecipeFor, getSkuProductTypes } from '~/modules/catalog/public'
import { effectiveIngredients } from '~/modules/catalog/shared'
import { assertTenantAllowsFnb, requireActorPermission, type IdentityAuthActor } from '~/modules/identity/public'
import { AppError } from '~/server/error-classify'
import { withTenant, type TenantTx } from '~/server/db'
import { nowIsoFrom } from '~/server/service-deps'
import { ZERO_QTY } from '../domain/costing'
import {
  directionForReason,
  type StockAdjustmentDirection,
  type StockAdjustmentReason,
} from '../domain/movement-types'
import { auditInventoryEvent } from './audit'
import { draftDocNo, nextDocNo } from './doc-no'
import { outletBusinessDateNow } from './gr-context.repo'
import { applyMovements, balanceKeyOf, lockStockBalances, type MovementIntent } from './ledger.service'
import { assertNoMenuSkus } from './menu-sku-guard'
import { assertOutletInScope, scopeOf } from './outlet-scope'
import { loadInventoryEnabledAt } from './sale-stock.repo'
import { stockAdjustment as adjTable, stockAdjustmentLine as adjLineTable } from './schema'
import { fail, loadSkuLabels, loadSkuNames, previewInRollback, updateLineMoney } from './stock-doc-common'
import { resolveStockMinus } from './stock-flags.service'
import { assertNoOpenStocktake } from './stocktake-guard'

export interface AdjLineInput {
  readonly skuId: string
  readonly uomId: string
  readonly qty: string
  readonly direction?: StockAdjustmentDirection | null
  readonly fromMenuSkuId?: string | null
  readonly fromMenuPortions?: string | null
}

export interface AdjDraftInput {
  readonly id?: string
  readonly outletId: string
  readonly reason: StockAdjustmentReason
  readonly note?: string | null
  readonly lines: readonly AdjLineInput[]
}

export interface MenuWasteLine {
  readonly skuId: string
  readonly uomId: string
  readonly uomCode: string
  /** Base quantity of the ingredient (recipe qty * portions). */
  readonly qty: string
}

export interface AdjPostLineResult {
  readonly lineId: string
  readonly lineNo: number
  /** null without `inventory.view_cost`. */
  readonly valueDelta: number | null
}

export interface AdjPostResult {
  readonly id: string
  readonly docNo: string
  readonly totalValueDelta: number | null
  readonly lines: readonly AdjPostLineResult[]
  readonly applied: boolean
}

export interface AdjListRow {
  readonly id: string
  readonly docNo: string
  readonly status: 'DRAFT' | 'POSTED' | 'CANCELED'
  readonly outletId: string
  readonly businessDate: string
  readonly reason: StockAdjustmentReason
  readonly lineCount: number
}

export interface AdjDetailLine {
  readonly id: string
  readonly lineNo: number
  readonly skuId: string
  /** Current catalog labels, read regardless of SKU status so old documents stay readable. */
  readonly skuCode: string
  readonly productName: string
  readonly uomId: string
  readonly uomCode: string
  readonly direction: StockAdjustmentDirection
  readonly qty: string
  readonly qtyBase: string
  readonly fromMenuSkuId: string | null
  readonly fromMenuPortions: string | null
  readonly valueDelta: number | null
}

export interface AdjDetail {
  readonly id: string
  readonly docNo: string
  readonly status: 'DRAFT' | 'POSTED' | 'CANCELED'
  readonly cancelReason: string | null
  readonly outletId: string
  readonly businessDate: string
  readonly reason: StockAdjustmentReason
  readonly note: string | null
  readonly totalValueDelta: number | null
  readonly lines: readonly AdjDetailLine[]
}

interface MenuIngredient {
  readonly skuId: string
  readonly qtyBase: Qty
  readonly baseUomId: string
  readonly baseUomCode: string
}

interface NormalizedAdjLine {
  readonly skuId: string
  readonly uomId: string
  readonly conversionFactor: Qty
  readonly direction: StockAdjustmentDirection
  readonly qty: Qty
  readonly qtyBase: Qty
  readonly fromMenuSkuId: string | null
  readonly fromMenuPortions: Qty | null
}

/** Expands `portions` of one menu SKU into ingredient base quantities from the current recipe, no modifiers (BR-STK-042). */
async function expandMenu(
  tx: TenantTx,
  tenantId: string,
  menuSkuId: string,
  portions: Qty,
): Promise<MenuIngredient[]> {
  if (cmpQty(portions, ZERO_QTY) <= 0) fail('admin.stock.err.qtyPositive')
  await assertTenantAllowsFnb(tx, tenantId)
  const types = await getSkuProductTypes(tx, tenantId, [menuSkuId])
  if (types.get(menuSkuId)?.productType !== 'MENU_FNB') fail('admin.stock.err.skuInvalid')

  const recipe = (await getRecipeFor(tx, tenantId, [menuSkuId])).get(menuSkuId) ?? []
  if (recipe.length === 0) fail('admin.stock.err.menuNoRecipe')

  const effective = effectiveIngredients(recipe, [], portions).filter(
    (e) => cmpQty(parseQty(e.qty), ZERO_QTY) > 0,
  )
  if (effective.length === 0) fail('admin.stock.err.menuNoRecipe')

  const ingIds = effective.map((e) => e.ingredientSkuId)
  const uomRes = await tx.execute<{ sku_id: string; base_uom_id: string; base_uom_code: string }>(sql`
    SELECT s.id AS sku_id, p.base_uom_id, u.code AS base_uom_code
    FROM sku s
    JOIN product p ON p.tenant_id = s.tenant_id AND p.id = s.product_id
    JOIN uom u ON u.tenant_id = p.tenant_id AND u.id = p.base_uom_id
    WHERE s.tenant_id = ${tenantId}::uuid
      AND s.id IN (${sql.join(ingIds.map((id) => sql`${id}::uuid`), sql`, `)})`)
  const uomBySku = new Map(uomRes.rows.map((r) => [r.sku_id, r]))

  return effective
    .map((e) => {
      const u = uomBySku.get(e.ingredientSkuId)
      if (!u) fail('admin.stock.err.skuInvalid')
      return {
        skuId: e.ingredientSkuId,
        qtyBase: parseQty(e.qty),
        baseUomId: u.base_uom_id,
        baseUomCode: u.base_uom_code,
      }
    })
    .sort((a, b) => (a.skuId < b.skuId ? -1 : a.skuId > b.skuId ? 1 : 0))
}

export async function previewMenuWaste(
  actor: IdentityAuthActor,
  input: { menuSkuId: string; portions: string },
): Promise<MenuWasteLine[]> {
  requireActorPermission(actor, 'inventory.stock_adjust')
  const portions = parseQty(input.portions)
  if (cmpQty(portions, ZERO_QTY) <= 0) fail('admin.stock.err.qtyPositive')
  return withTenant(actor.tenantId, async (tx) => {
    const items = await expandMenu(tx, actor.tenantId, input.menuSkuId, portions)
    return items.map((m) => ({
      skuId: m.skuId,
      uomId: m.baseUomId,
      uomCode: m.baseUomCode,
      qty: normalizeQty(m.qtyBase),
    }))
  })
}

async function normalizeAdjLines(
  tx: TenantTx,
  tenantId: string,
  reason: StockAdjustmentReason,
  inputs: readonly AdjLineInput[],
): Promise<NormalizedAdjLine[]> {
  if (inputs.length === 0) fail('admin.stock.err.docNeedsLine')
  const fixed = directionForReason(reason)

  // Validate directions and split menu vs normal lines.
  const menuGroups = new Map<string, { menuSkuId: string; portions: Qty; items?: Map<string, MenuIngredient>; seenSkus: Set<string> }>()
  const normalPairs: Array<{ skuId: string; uomId: string }> = []

  const directions: StockAdjustmentDirection[] = []
  for (const inp of inputs) {
    if (inp.fromMenuSkuId) {
      if (fixed === 'IN' || inp.direction === 'IN') fail('admin.stock.err.directionInvalid')
      if (!inp.fromMenuPortions) fail('admin.stock.err.qtyPositive')
      const portions = parseQty(inp.fromMenuPortions)
      if (cmpQty(portions, ZERO_QTY) <= 0) fail('admin.stock.err.qtyPositive')
      if (!isUuid(inp.fromMenuSkuId)) fail('admin.stock.err.skuInvalid')
      const gKey = `${inp.fromMenuSkuId}|${normalizeQty(portions)}`
      if (!menuGroups.has(gKey)) {
        menuGroups.set(gKey, { menuSkuId: inp.fromMenuSkuId, portions, seenSkus: new Set() })
      }
      directions.push('OUT')
    } else {
      let dir: StockAdjustmentDirection
      if (fixed !== null) {
        if (inp.direction && inp.direction !== fixed) fail('admin.stock.err.directionInvalid')
        dir = fixed
      } else {
        if (!inp.direction) fail('admin.stock.err.directionInvalid')
        dir = inp.direction
      }
      directions.push(dir)
      if (!isUuid(inp.skuId) || !isUuid(inp.uomId)) fail('admin.stock.err.skuUomInvalid')
      normalPairs.push({ skuId: inp.skuId, uomId: inp.uomId })
    }
  }

  // Expand each distinct (menuSkuId, portions) group once.
  for (const grp of menuGroups.values()) {
    const ingredients = await expandMenu(tx, tenantId, grp.menuSkuId, grp.portions)
    grp.items = new Map(ingredients.map((m) => [m.skuId, m]))
  }

  // Look up sku_uom factors for all non-menu lines in one query.
  const factorByKey = new Map<string, string>()
  if (normalPairs.length > 0) {
    const uomRes = await tx.execute<{ sku_id: string; uom_id: string; conversion_factor: string }>(sql`
      SELECT sku_id, uom_id, conversion_factor::text AS conversion_factor
      FROM sku_uom
      WHERE tenant_id = ${tenantId}::uuid
        AND (sku_id, uom_id) IN (${sql.join(
          normalPairs.map((p) => sql`(${p.skuId}::uuid, ${p.uomId}::uuid)`),
          sql`, `,
        )})`)
    for (const r of uomRes.rows) {
      factorByKey.set(`${r.sku_id}|${r.uom_id}`, r.conversion_factor)
    }
  }

  const out: NormalizedAdjLine[] = []
  const one = parseQty('1')
  for (let i = 0; i < inputs.length; i += 1) {
    const inp = inputs[i]!
    const dir = directions[i]!
    if (inp.fromMenuSkuId) {
      const portions = parseQty(inp.fromMenuPortions!)
      const gKey = `${inp.fromMenuSkuId}|${normalizeQty(portions)}`
      const grp = menuGroups.get(gKey)!
      const ing = grp.items!.get(inp.skuId)
      if (!ing || grp.seenSkus.has(inp.skuId)) fail('admin.stock.err.menuRecipeChanged')
      grp.seenSkus.add(inp.skuId)
      out.push({
        skuId: ing.skuId,
        uomId: ing.baseUomId,
        conversionFactor: one,
        direction: 'OUT',
        qty: ing.qtyBase,
        qtyBase: ing.qtyBase,
        fromMenuSkuId: inp.fromMenuSkuId,
        fromMenuPortions: portions,
      })
    } else {
      const qty = parseQty(inp.qty)
      if (cmpQty(qty, ZERO_QTY) <= 0) fail('admin.stock.err.qtyPositive')
      const factorRaw = factorByKey.get(`${inp.skuId}|${inp.uomId}`)
      if (!factorRaw) fail('admin.stock.err.uomNotOfSku')
      const factor = parseQty(factorRaw)
      out.push({
        skuId: inp.skuId,
        uomId: inp.uomId,
        conversionFactor: factor,
        direction: dir,
        qty,
        qtyBase: mulQty(qty, factor),
        fromMenuSkuId: null,
        fromMenuPortions: null,
      })
    }
  }

  await assertNoMenuSkus(
    tx,
    tenantId,
    out.map((l) => l.skuId),
  )
  return out
}

export async function saveAdjDraft(
  actor: IdentityAuthActor,
  input: AdjDraftInput,
): Promise<{ id: string; docNo: string }> {
  return withTenant(actor.tenantId, async (tx) => {
    requireActorPermission(actor, 'inventory.stock_adjust', { outletId: input.outletId })
    const enabledAt = await loadInventoryEnabledAt(tx, actor.tenantId, input.outletId)
    if (!enabledAt) throw new AppError('VALIDATION_FAILED', 'admin.stock.trackingNotEnabled')

    const lines = await normalizeAdjLines(tx, actor.tenantId, input.reason, input.lines)
    const nowIso = new Date().toISOString()
    const bd = await outletBusinessDateNow(tx, actor.tenantId, input.outletId, nowIso)
    const note = input.note?.trim() || null

    let id = input.id
    let docNo: string
    if (id) {
      const existing = await tx.execute<{ id: string; outlet_id: string; status: string; doc_no: string }>(sql`
        SELECT id, outlet_id, status, doc_no FROM stock_adjustment
        WHERE tenant_id = ${actor.tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`)
      const row = existing.rows[0]
      if (!row) fail('admin.stock.err.docNotFound')
      if (row.status !== 'DRAFT') fail('admin.stock.err.docAlreadyPosted')
      if (row.outlet_id !== input.outletId) fail('admin.stock.err.outletInvalid')
      docNo = row.doc_no
      await tx.delete(adjLineTable).where(and(eq(adjLineTable.tenantId, actor.tenantId), eq(adjLineTable.stockAdjustmentId, id)))
      await tx
        .update(adjTable)
        .set({ reason: input.reason, note, businessDate: bd, updatedAt: nowIso })
        .where(and(eq(adjTable.tenantId, actor.tenantId), eq(adjTable.id, id)))
    } else {
      id = idGen.newId()
      docNo = draftDocNo()
      await tx.insert(adjTable).values({
        id,
        tenantId: actor.tenantId,
        outletId: input.outletId,
        docNo,
        status: 'DRAFT',
        businessDate: bd,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: actor.appUserId,
        postedAt: null,
        postedBy: null,
        note,
        reason: input.reason,
        totalValueDelta: null,
      })
    }

    await tx.insert(adjLineTable).values(
      lines.map((l, idx) => ({
        id: idGen.newId(),
        tenantId: actor.tenantId,
        stockAdjustmentId: id!,
        lineNo: idx + 1,
        skuId: l.skuId,
        uomId: l.uomId,
        conversionFactor: normalizeQty(l.conversionFactor),
        direction: l.direction,
        qty: normalizeQty(l.qty),
        qtyBase: normalizeQty(l.qtyBase),
        fromMenuSkuId: l.fromMenuSkuId,
        fromMenuPortions: l.fromMenuPortions ? normalizeQty(l.fromMenuPortions) : null,
        valueDelta: null,
      })),
    )

    return { id, docNo }
  })
}

async function postAdjCore(tx: TenantTx, actor: IdentityAuthActor, id: string): Promise<AdjPostResult> {
  const canViewCost = actor.permissions.has('inventory.view_cost')
  const headRes = await tx.execute<{
    id: string
    outlet_id: string
    doc_no: string
    status: string
    reason: StockAdjustmentReason
    total_value_delta: string | number | null
  }>(sql`
    SELECT id, outlet_id, doc_no, status, reason, total_value_delta
    FROM stock_adjustment WHERE tenant_id = ${actor.tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`)
  const header = headRes.rows[0]
  if (!header) fail('admin.stock.err.docNotFound')
  requireActorPermission(actor, 'inventory.stock_adjust', { outletId: header.outlet_id })

  const storedLines = await tx
    .select()
    .from(adjLineTable)
    .where(and(eq(adjLineTable.tenantId, actor.tenantId), eq(adjLineTable.stockAdjustmentId, id)))
    .orderBy(adjLineTable.lineNo)

  if (header.status === 'POSTED') {
    return {
      id: header.id,
      docNo: header.doc_no,
      totalValueDelta:
        !canViewCost || header.total_value_delta === null ? null : Number(header.total_value_delta),
      lines: storedLines.map((l) => ({
        lineId: l.id,
        lineNo: l.lineNo,
        valueDelta: canViewCost ? l.valueDelta : null,
      })),
      applied: false,
    }
  }

  const enabledAt = await loadInventoryEnabledAt(tx, actor.tenantId, header.outlet_id)
  if (!enabledAt) throw new AppError('VALIDATION_FAILED', 'admin.stock.trackingNotEnabled')
  if (storedLines.length === 0) fail('admin.stock.err.emptyDocNotPostable')

  const uniqueSkuIds = [...new Set(storedLines.map((l) => l.skuId))]
  await assertNoMenuSkus(tx, actor.tenantId, uniqueSkuIds)
  await assertNoOpenStocktake(tx, actor.tenantId, header.outlet_id, uniqueSkuIds)
  const balances = await lockStockBalances(
    tx,
    actor.tenantId,
    uniqueSkuIds.map((skuId) => ({ outletId: header.outlet_id, skuId })),
  )
  const labels = await loadSkuLabels(tx, actor.tenantId, uniqueSkuIds)

  const nowIso = new Date().toISOString()
  const bd = await outletBusinessDateNow(tx, actor.tenantId, header.outlet_id, nowIso)
  const docNo = await nextDocNo(tx, {
    tenantId: actor.tenantId,
    outletId: header.outlet_id,
    kind: 'ADJ',
    businessDate: bd,
  })

  // Lines are checked in order against a running per-SKU balance, then written in one ledger call.
  const available = new Map(uniqueSkuIds.map((skuId) => [skuId, balances.get(balanceKeyOf(header.outlet_id, skuId))!.qty]))
  const intents: MovementIntent[] = storedLines.map((line) => {
    const qtyBase = parseQty(line.qtyBase)
    const avail = available.get(line.skuId)!
    if (line.direction === 'OUT' && cmpQty(avail, qtyBase) < 0) {
      throw new AppError('VALIDATION_FAILED', 'admin.stock.err.insufficientStock', {
        params: { item: labels.get(line.skuId) ?? line.skuId, available: normalizeQty(avail) },
      })
    }
    const signed = line.direction === 'OUT' ? negQty(qtyBase) : qtyBase
    available.set(line.skuId, addQty(avail, signed))
    return {
      outletId: header.outlet_id,
      skuId: line.skuId,
      kind: 'ADJUST',
      qty: signed,
      movementType: 'STOCK_ADJUSTMENT',
      sourceType: 'ADJ_LINE',
      sourceId: line.id,
      occurredAt: nowIso,
      businessDate: bd,
      order: line.lineNo,
    }
  })
  const applied = await applyMovements(tx, { tenantId: actor.tenantId, actorId: actor.appUserId, processedAt: nowIso }, intents)
  const outcomes = storedLines.map((line, i) => ({ lineId: line.id, lineNo: line.lineNo, valueDelta: applied.applied[i]!.valueDelta }))
  const totalValueDelta = outcomes.reduce((acc, o) => addMoney(acc, o.valueDelta), toMoney(0))

  await updateLineMoney(
    tx,
    actor.tenantId,
    'stock_adjustment_line',
    ['value_delta'],
    outcomes.map((o) => ({ id: o.lineId, values: [o.valueDelta] })),
  )

  await tx
    .update(adjTable)
    .set({
      status: 'POSTED',
      docNo,
      businessDate: bd,
      postedAt: nowIso,
      postedBy: actor.appUserId,
      totalValueDelta,
      updatedAt: nowIso,
    })
    .where(and(eq(adjTable.tenantId, actor.tenantId), eq(adjTable.id, id)))

  await resolveStockMinus(tx, {
    tenantId: actor.tenantId,
    outletId: header.outlet_id,
    skuIds: uniqueSkuIds,
  })

  await auditInventoryEvent(tx, {
    action: 'stock_adjustment.posted',
    entityType: 'stock_adjustment',
    entityId: id,
    entityLabel: docNo,
    outletId: header.outlet_id,
    actorUserId: actor.appUserId,
    afterData: {
      doc_no: docNo,
      reason: header.reason,
      line_count: storedLines.length,
      total_value_delta: totalValueDelta,
    },
  })

  return {
    id,
    docNo,
    totalValueDelta: canViewCost ? totalValueDelta : null,
    lines: outcomes.map((o) => ({
      lineId: o.lineId,
      lineNo: o.lineNo,
      valueDelta: canViewCost ? o.valueDelta : null,
    })),
    applied: true,
  }
}

export async function postStockAdjustment(actor: IdentityAuthActor, id: string): Promise<AdjPostResult> {
  return withTenant(actor.tenantId, (tx) => postAdjCore(tx, actor, id))
}

export async function previewStockAdjustment(actor: IdentityAuthActor, id: string): Promise<AdjPostResult> {
  return previewInRollback(actor.tenantId, (tx) => postAdjCore(tx, actor, id))
}

export async function listStockAdjustments(
  actor: IdentityAuthActor,
  filter: { outletId?: string } = {},
): Promise<AdjListRow[]> {
  requireActorPermission(actor, 'inventory.stock_adjust', filter.outletId ? { outletId: filter.outletId } : undefined)
  const scope = scopeOf(actor)
  if (filter.outletId) assertOutletInScope(scope, filter.outletId)
  if (scope !== null && scope.length === 0) return []

  return withTenant(actor.tenantId, async (tx) => {
    const conds = [eq(adjTable.tenantId, actor.tenantId)]
    if (filter.outletId) conds.push(eq(adjTable.outletId, filter.outletId))
    else if (scope !== null) conds.push(inArray(adjTable.outletId, [...scope]))

    const rows = await tx
      .select({
        id: adjTable.id,
        docNo: adjTable.docNo,
        status: adjTable.status,
        outletId: adjTable.outletId,
        businessDate: adjTable.businessDate,
        reason: adjTable.reason,
        lineCount: sql<number>`(SELECT count(*)::int FROM stock_adjustment_line l WHERE l.tenant_id = ${adjTable.tenantId} AND l.stock_adjustment_id = ${adjTable.id})`,
      })
      .from(adjTable)
      .where(and(...conds))
      .orderBy(desc(adjTable.businessDate), desc(adjTable.createdAt))
      .limit(200)

    return rows.map((r) => ({
      id: r.id,
      docNo: r.docNo,
      status: r.status as AdjListRow['status'],
      outletId: r.outletId,
      businessDate: r.businessDate,
      reason: r.reason as StockAdjustmentReason,
      lineCount: Number(r.lineCount),
    }))
  })
}

export async function listAdjPage(
  actor: IdentityAuthActor,
  query: StockDocListQuery,
  deps?: { nowIso?: () => string },
): Promise<PagedRows<AdjListRow>> {
  requireActorPermission(actor, 'inventory.stock_adjust', query.outletId ? { outletId: query.outletId } : undefined)
  const scope = scopeOf(actor)
  if (query.outletId) assertOutletInScope(scope, query.outletId)
  if (scope !== null && scope.length === 0) return { rows: [], total: 0 }
  const pattern = searchPattern(query.q)
  const page = query.page ?? 1

  return withTenant(actor.tenantId, async (tx) => {
    const listWindow = await resolveDocDateWindow(tx, actor.tenantId, scope, query, nowIsoFrom(deps))
    const rows = await tx
      .select({
        id: adjTable.id,
        docNo: adjTable.docNo,
        status: adjTable.status,
        outletId: adjTable.outletId,
        businessDate: adjTable.businessDate,
        reason: adjTable.reason,
        lineCount: sql<number>`(SELECT count(*)::int FROM stock_adjustment_line l WHERE l.tenant_id = ${adjTable.tenantId} AND l.stock_adjustment_id = ${adjTable.id})`,
        total: sql<number>`count(*) OVER ()`.mapWith(Number),
      })
      .from(adjTable)
      .where(
        and(
          eq(adjTable.tenantId, actor.tenantId),
          scope === null ? sql`true` : inArray(adjTable.outletId, [...scope]),
          query.outletId ? eq(adjTable.outletId, query.outletId) : sql`true`,
          query.status ? eq(adjTable.status, query.status) : sql`true`,
          gte(adjTable.businessDate, listWindow.dateFrom),
          lte(adjTable.businessDate, listWindow.dateTo),
          pattern
            ? or(
                sql`${adjTable.docNo} ILIKE ${pattern} ESCAPE '\\'`,
                lineSkuMatch('stock_adjustment_line', 'stock_adjustment_id', sql`${adjTable.id}`, sql`${adjTable.tenantId}`, pattern),
              )
            : sql`true`,
        ),
      )
      .orderBy(desc(adjTable.businessDate), desc(adjTable.docNo), desc(adjTable.id))
      .limit(STOCK_DOC_PAGE_SIZE)
      .offset((page - 1) * STOCK_DOC_PAGE_SIZE)

    return {
      rows: rows.map(({ total: _total, ...r }) => ({
        id: r.id,
        docNo: r.docNo,
        status: r.status as AdjListRow['status'],
        outletId: r.outletId,
        businessDate: r.businessDate,
        reason: r.reason as StockAdjustmentReason,
        lineCount: Number(r.lineCount),
      })),
      total: rows[0]?.total ?? 0,
      window: listWindow,
    }
  })
}

export async function getStockAdjustment(actor: IdentityAuthActor, id: string): Promise<AdjDetail> {
  const canViewCost = actor.permissions.has('inventory.view_cost')
  return withTenant(actor.tenantId, async (tx) => {
    const heads = await tx
      .select({
        id: adjTable.id,
        docNo: adjTable.docNo,
        status: adjTable.status,
        cancelReason: adjTable.cancelReason,
        outletId: adjTable.outletId,
        businessDate: adjTable.businessDate,
        reason: adjTable.reason,
        note: adjTable.note,
        totalValueDelta: adjTable.totalValueDelta,
      })
      .from(adjTable)
      .where(and(eq(adjTable.tenantId, actor.tenantId), eq(adjTable.id, id)))
    const h = heads[0]
    if (!h) fail('admin.stock.err.docNotFound')
    requireActorPermission(actor, 'inventory.stock_adjust', { outletId: h.outletId })

    const linesRes = await tx.execute<{
      id: string
      line_no: number
      sku_id: string
      uom_id: string
      uom_code: string
      direction: StockAdjustmentDirection
      qty: string
      qty_base: string
      from_menu_sku_id: string | null
      from_menu_portions: string | null
      value_delta: string | number | null
    }>(sql`
      SELECT l.id, l.line_no, l.sku_id, l.uom_id, u.code AS uom_code,
             l.direction, l.qty::text AS qty, l.qty_base::text AS qty_base,
             l.from_menu_sku_id, l.from_menu_portions::text AS from_menu_portions, l.value_delta
      FROM stock_adjustment_line l
      JOIN uom u ON u.tenant_id = l.tenant_id AND u.id = l.uom_id
      WHERE l.tenant_id = ${actor.tenantId}::uuid AND l.stock_adjustment_id = ${id}::uuid
      ORDER BY l.line_no`)
    const names = await loadSkuNames(tx, actor.tenantId, linesRes.rows.map((l) => l.sku_id))

    return {
      id: h.id,
      docNo: h.docNo,
      status: h.status as AdjDetail['status'],
      cancelReason: h.cancelReason,
      outletId: h.outletId,
      businessDate: h.businessDate,
      reason: h.reason as StockAdjustmentReason,
      note: h.note,
      totalValueDelta: canViewCost ? h.totalValueDelta : null,
      lines: linesRes.rows.map((l) => ({
        id: l.id,
        lineNo: Number(l.line_no),
        skuId: l.sku_id,
        skuCode: names.get(l.sku_id)?.skuCode ?? '',
        productName: names.get(l.sku_id)?.productName ?? '',
        uomId: l.uom_id,
        uomCode: l.uom_code,
        direction: l.direction,
        qty: normalizeQty(parseQty(l.qty)),
        qtyBase: normalizeQty(parseQty(l.qty_base)),
        fromMenuSkuId: l.from_menu_sku_id,
        fromMenuPortions: l.from_menu_portions === null ? null : normalizeQty(parseQty(l.from_menu_portions)),
        valueDelta: !canViewCost || l.value_delta === null ? null : Number(l.value_delta),
      })),
    }
  })
}
