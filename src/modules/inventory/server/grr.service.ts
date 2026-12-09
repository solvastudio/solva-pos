import '@tanstack/react-start/server-only'
import { and, desc, eq, gte, inArray, lte, or, sql } from 'drizzle-orm'
import { STOCK_DOC_PAGE_SIZE, type StockDocListQuery } from '~/lib/contracts/inventory'
import { lineSkuMatch, searchPattern, type PagedRows } from './stock-doc-list'
import { resolveDocDateWindow } from './stock-doc-window'
import {
  addMoney,
  allocateLR,
  cmpQty,
  mulQty,
  negMoney,
  normalizeQty,
  parseQty,
  proRate,
  subMoney,
  subQty,
  toMoney,
  type Money,
  type Qty,
} from '~/lib/kernel'
import { runtimeIdGenerator as idGen } from '~/lib/runtime-id'
import { requireActorPermission, type IdentityAuthActor } from '~/modules/identity/public'
import { AppError } from '~/server/error-classify'
import { withTenant, type TenantTx } from '~/server/db'
import { nowIsoFrom } from '~/server/service-deps'
import { ZERO_QTY } from '../domain/costing'
import { effectiveCostOf } from '../domain/fifo-semu'
import { auditInventoryEvent } from './audit'
import { insertCogsAdjustments, type CogsAdjustmentInsert } from './cogs-adjustment.repo'
import { draftDocNo, nextDocNo } from './doc-no'
import { outletBusinessDateNow } from './gr-context.repo'
import { loadGrLineStates, lockPostedGr, type GrLineWithState } from './gr-line-state.repo'
import { applyMovements, balanceKeyOf, lockStockBalances, type MovementIntent } from './ledger.service'
import { assertOutletInScope, scopeOf } from './outlet-scope'
import {
  goodsReceipt as grTable,
  purchaseReturn as grrTable,
  purchaseReturnLine as grrLineTable,
} from './schema'
import { fail, loadSkuLabels, loadSkuNames, previewInRollback, updateLineMoney } from './stock-doc-common'
import { assertNoOpenStocktake } from './stocktake-guard'

export interface GrrLineInput {
  readonly grLineId: string
  readonly qty: string
}

export interface GrrDraftInput {
  readonly id?: string
  readonly goodsReceiptId: string
  readonly ppnAmount?: number | null
  readonly note?: string | null
  readonly lines: readonly GrrLineInput[]
}

export interface GrrSaveResult {
  readonly id: string
  readonly docNo: string
  /** Stored return VAT (prefill or typed); always 0 for a non-PKP receipt. */
  readonly ppnAmount: number
}

export interface GrrPostLineResult {
  readonly lineId: string
  readonly lineNo: number
  /** null without `inventory.view_cost`. */
  readonly costValue: number | null
  readonly stockValueDelta: number | null
  readonly cogsDelta: number | null
}

export interface GrrPostResult {
  readonly id: string
  readonly docNo: string
  readonly totalValue: number | null
  readonly ppnAmount: number
  readonly lines: readonly GrrPostLineResult[]
  readonly applied: boolean
}

export interface GrrListRow {
  readonly id: string
  readonly docNo: string
  readonly status: 'DRAFT' | 'POSTED' | 'CANCELED'
  readonly outletId: string
  readonly businessDate: string
  readonly goodsReceiptId: string
  readonly grDocNo: string
  readonly supplierId: string
  readonly totalValue: number | null
}

export interface GrrDetailLine {
  readonly id: string
  readonly lineNo: number
  readonly grLineId: string
  readonly skuId: string
  /** Current catalog labels, read regardless of SKU status so old documents stay readable. */
  readonly skuCode: string
  readonly productName: string
  readonly uomId: string
  readonly qty: string
  readonly qtyBase: string
  /** Typed/derived VAT share (invoice data, always visible). */
  readonly ppnAlloc: number
  readonly costValue: number | null
  readonly stockValueDelta: number | null
  readonly cogsDelta: number | null
}

export interface GrrDetail {
  readonly id: string
  readonly docNo: string
  readonly status: 'DRAFT' | 'POSTED' | 'CANCELED'
  readonly cancelReason: string | null
  readonly outletId: string
  readonly businessDate: string
  readonly goodsReceiptId: string
  readonly grDocNo: string
  readonly supplierId: string
  readonly isPkp: boolean
  readonly ppnAmount: number
  readonly note: string | null
  readonly totalValue: number | null
  readonly lines: readonly GrrDetailLine[]
}

interface NormalizedGrrLine {
  readonly grLine: GrLineWithState
  readonly qty: Qty
  readonly qtyBase: Qty
}

/** Validates line shape (known GR line, no duplicates, qty > 0). Limits are checked at posting. */
function normalizeGrrLines(inputs: readonly GrrLineInput[], grLines: readonly GrLineWithState[]): NormalizedGrrLine[] {
  if (inputs.length === 0) fail('admin.stock.err.docNeedsLine')
  const byId = new Map(grLines.map((l) => [l.id, l]))
  const seen = new Set<string>()
  const out: NormalizedGrrLine[] = []
  for (const inp of inputs) {
    if (seen.has(inp.grLineId)) fail('admin.stock.err.docNotFound')
    seen.add(inp.grLineId)
    const grLine = byId.get(inp.grLineId)
    if (!grLine) fail('admin.stock.err.docNotFound')
    const qty = parseQty(inp.qty)
    if (cmpQty(qty, ZERO_QTY) <= 0) fail('admin.stock.err.qtyPositive')
    const qtyBase = mulQty(qty, grLine.conversionFactor)
    out.push({ grLine, qty, qtyBase })
  }
  return out
}

/** Proportional VAT prefill per line (BR-STK-041): R(netPpn * qtyBase / netQtyBase) on taxable lines, else 0. */
function ppnPrefillWeights(lines: readonly NormalizedGrrLine[], isPkp: boolean): Money[] {
  return lines.map((l) => {
    const s = l.grLine.state
    if (!isPkp || !l.grLine.taxable || cmpQty(s.netQtyBase, ZERO_QTY) <= 0) return toMoney(0)
    const q = cmpQty(l.qtyBase, s.netQtyBase) > 0 ? s.netQtyBase : l.qtyBase
    return cmpQty(q, s.netQtyBase) === 0 ? s.netPpn : proRate(s.netPpn, q, s.netQtyBase)
  })
}

/** Splits the header return VAT over the lines by the prefill weights (largest remainder). */
function allocateReturnPpn(ppnAmount: Money, weights: readonly Money[]): Money[] {
  if (ppnAmount === 0) return weights.map(() => toMoney(0))
  const sum = weights.reduce((a, b) => a + b, 0)
  if (sum <= 0) fail('admin.stock.err.ppnNeedsTaxableLine')
  return allocateLR(ppnAmount, weights, weights.map((_, i) => i)) as Money[]
}

export async function saveGrrDraft(actor: IdentityAuthActor, input: GrrDraftInput): Promise<GrrSaveResult> {
  return withTenant(actor.tenantId, async (tx) => {
    const gr = await lockPostedGr(tx, actor.tenantId, input.goodsReceiptId)
    requireActorPermission(actor, 'inventory.cost_adjust', { outletId: gr.outletId })
    const ppnAllowed = gr.isPkp && gr.supplierIsPkp
    if (!gr.supplierIsPkp && (input.ppnAmount ?? 0) !== 0) fail('admin.stock.err.ppnSupplierNotPkp')

    const grLines = await loadGrLineStates(tx, actor.tenantId, gr.id)
    const lines = normalizeGrrLines(input.lines, grLines)
    const weights = ppnPrefillWeights(lines, ppnAllowed)
    const prefillTotal = toMoney(weights.reduce((a, b) => a + b, 0))
    const ppnAmount = ppnAllowed ? toMoney(input.ppnAmount ?? prefillTotal) : toMoney(0)
    if (ppnAmount < 0) fail('admin.stock.err.lineValueNegative')
    const ppnAllocs = allocateReturnPpn(ppnAmount, weights)

    const nowIso = new Date().toISOString()
    const bd = await outletBusinessDateNow(tx, actor.tenantId, gr.outletId, nowIso)
    const note = input.note?.trim() || null

    let id = input.id
    let docNo: string
    if (id) {
      const existing = await tx.execute<{ outlet_id: string; status: string; doc_no: string }>(sql`
        SELECT outlet_id, status, doc_no FROM purchase_return
        WHERE tenant_id = ${actor.tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`)
      const row = existing.rows[0]
      if (!row) fail('admin.stock.err.docNotFound')
      if (row.status !== 'DRAFT') fail('admin.stock.err.docAlreadyPosted')
      if (row.outlet_id !== gr.outletId) fail('admin.stock.err.outletInvalid')
      docNo = row.doc_no
      await tx.delete(grrLineTable).where(and(eq(grrLineTable.tenantId, actor.tenantId), eq(grrLineTable.purchaseReturnId, id)))
      await tx
        .update(grrTable)
        .set({
          goodsReceiptId: gr.id,
          supplierId: gr.supplierId,
          isPkp: gr.isPkp,
          ppnAmount,
          note,
          businessDate: bd,
          updatedAt: nowIso,
        })
        .where(and(eq(grrTable.tenantId, actor.tenantId), eq(grrTable.id, id)))
    } else {
      id = idGen.newId()
      docNo = draftDocNo()
      await tx.insert(grrTable).values({
        id,
        tenantId: actor.tenantId,
        outletId: gr.outletId,
        docNo,
        status: 'DRAFT',
        businessDate: bd,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: actor.appUserId,
        postedAt: null,
        postedBy: null,
        note,
        goodsReceiptId: gr.id,
        supplierId: gr.supplierId,
        isPkp: gr.isPkp,
        ppnAmount,
        totalValue: toMoney(0),
      })
    }

    await tx.insert(grrLineTable).values(
      lines.map((l, idx) => ({
        id: idGen.newId(),
        tenantId: actor.tenantId,
        purchaseReturnId: id!,
        lineNo: idx + 1,
        grLineId: l.grLine.id,
        skuId: l.grLine.skuId,
        uomId: l.grLine.uomId,
        conversionFactor: normalizeQty(l.grLine.conversionFactor),
        qty: normalizeQty(l.qty),
        qtyBase: normalizeQty(l.qtyBase),
        ppnAlloc: ppnAllocs[idx]!,
        costValue: null,
        stockValueDelta: null,
        cogsDelta: null,
      })),
    )

    return { id, docNo, ppnAmount }
  })
}

async function postGrrCore(tx: TenantTx, actor: IdentityAuthActor, id: string): Promise<GrrPostResult> {
  const canViewCost = actor.permissions.has('inventory.view_cost')
  const headRes = await tx.execute<{
    id: string
    outlet_id: string
    doc_no: string
    status: string
    goods_receipt_id: string
    ppn_amount: string | number
    total_value: string | number
  }>(sql`
    SELECT id, outlet_id, doc_no, status, goods_receipt_id, ppn_amount, total_value
    FROM purchase_return WHERE tenant_id = ${actor.tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`)
  const header = headRes.rows[0]
  if (!header) fail('admin.stock.err.docNotFound')
  requireActorPermission(actor, 'inventory.cost_adjust', { outletId: header.outlet_id })

  const storedLines = await tx
    .select()
    .from(grrLineTable)
    .where(and(eq(grrLineTable.tenantId, actor.tenantId), eq(grrLineTable.purchaseReturnId, id)))
    .orderBy(grrLineTable.lineNo)

  if (header.status === 'POSTED') {
    return {
      id: header.id,
      docNo: header.doc_no,
      totalValue: canViewCost ? Number(header.total_value) : null,
      ppnAmount: Number(header.ppn_amount),
      lines: storedLines.map((l) => ({
        lineId: l.id,
        lineNo: l.lineNo,
        costValue: canViewCost ? l.costValue : null,
        stockValueDelta: canViewCost ? l.stockValueDelta : null,
        cogsDelta: canViewCost ? l.cogsDelta : null,
      })),
      applied: false,
    }
  }

  const gr = await lockPostedGr(tx, actor.tenantId, header.goods_receipt_id)
  const grLines = await loadGrLineStates(tx, actor.tenantId, gr.id)
  const norm = normalizeGrrLines(
    storedLines.map((s) => ({ grLineId: s.grLineId, qty: s.qty })),
    grLines,
  )

  const uniqueSkuIds = [...new Set(norm.map((n) => n.grLine.skuId))]
  await assertNoOpenStocktake(tx, actor.tenantId, gr.outletId, uniqueSkuIds)
  const balances = await lockStockBalances(
    tx,
    actor.tenantId,
    uniqueSkuIds.map((skuId) => ({ outletId: gr.outletId, skuId })),
  )
  const labels = await loadSkuLabels(tx, actor.tenantId, uniqueSkuIds)

  const headerPpn = toMoney(Number(header.ppn_amount))
  if (!gr.supplierIsPkp && headerPpn !== 0) fail('admin.stock.err.ppnSupplierNotPkp')
  const ppnAllocs = allocateReturnPpn(headerPpn, ppnPrefillWeights(norm, gr.isPkp && gr.supplierIsPkp))

  const nowIso = new Date().toISOString()
  const bd = await outletBusinessDateNow(tx, actor.tenantId, gr.outletId, nowIso)
  const docNo = await nextDocNo(tx, {
    tenantId: actor.tenantId,
    outletId: gr.outletId,
    kind: 'GRR',
    businessDate: bd,
  })

  // Validate every line against a running per-SKU balance first, then write all movements in one call.
  const available = new Map(uniqueSkuIds.map((skuId) => [skuId, balances.get(balanceKeyOf(gr.outletId, skuId))!.qty]))
  const intents: MovementIntent[] = []
  const costValues: Money[] = []
  for (let i = 0; i < norm.length; i += 1) {
    const l = norm[i]!
    const skuId = l.grLine.skuId
    const s0 = l.grLine.state

    if (cmpQty(l.qtyBase, s0.netQtyBase) > 0) {
      throw new AppError('VALIDATION_FAILED', 'admin.stock.err.returnExceedsLine', {
        params: {
          item: labels.get(skuId) ?? skuId,
          max: `${normalizeQty(s0.netQtyBase)} ${l.grLine.baseUomCode}`,
        },
      })
    }

    const costValue = effectiveCostOf(s0, l.qtyBase)
    if (subMoney(s0.netCostValue, costValue) < 0 || subMoney(s0.netPpn, ppnAllocs[i]!) < 0) {
      fail('admin.stock.err.grLineNetNegative')
    }

    const avail = available.get(skuId)!
    if (cmpQty(avail, l.qtyBase) < 0) {
      throw new AppError('VALIDATION_FAILED', 'admin.stock.err.insufficientStock', {
        params: { item: labels.get(skuId) ?? skuId, available: normalizeQty(avail) },
      })
    }
    available.set(skuId, subQty(avail, l.qtyBase))
    costValues.push(costValue)
    intents.push({
      outletId: gr.outletId,
      skuId,
      kind: 'OUT_VALUE',
      qty: l.qtyBase,
      valueIn: costValue,
      movementType: 'PURCHASE_RETURN',
      sourceType: 'GRR_LINE',
      sourceId: storedLines[i]!.id,
      occurredAt: nowIso,
      businessDate: bd,
      order: i + 1,
    })
  }

  const applied = await applyMovements(
    tx,
    { tenantId: actor.tenantId, actorId: actor.appUserId, processedAt: nowIso },
    intents,
  )

  const cogsRows: CogsAdjustmentInsert[] = []
  const outcomes = norm.map((l, i) => {
    const stored = storedLines[i]!
    const costValue = costValues[i]!
    const stockValueDelta = applied.applied[i]!.valueDelta
    const cogsDelta = applied.applied[i]!.residual
    if (addMoney(stockValueDelta, cogsDelta) !== negMoney(costValue)) {
      throw new Error('GRR invariant violated')
    }
    if (cogsDelta !== 0) {
      cogsRows.push({
        id: idGen.newId(),
        tenantId: actor.tenantId,
        outletId: gr.outletId,
        skuId: l.grLine.skuId,
        processedAt: nowIso,
        occurredAt: nowIso,
        businessDate: bd,
        amount: cogsDelta,
        sourceType: 'GRR_LINE',
        sourceId: stored.id,
        createdBy: actor.appUserId,
      })
    }
    return { lineId: stored.id, lineNo: stored.lineNo, ppnAlloc: ppnAllocs[i]!, costValue, stockValueDelta, cogsDelta }
  })
  const totalValue = outcomes.reduce((acc, o) => addMoney(acc, o.costValue), toMoney(0))

  await updateLineMoney(
    tx,
    actor.tenantId,
    'purchase_return_line',
    ['ppn_alloc', 'cost_value', 'stock_value_delta', 'cogs_delta'],
    outcomes.map((o) => ({ id: o.lineId, values: [o.ppnAlloc, o.costValue, o.stockValueDelta, o.cogsDelta] })),
  )

  await insertCogsAdjustments(tx, cogsRows)

  await tx
    .update(grrTable)
    .set({
      status: 'POSTED',
      docNo,
      businessDate: bd,
      postedAt: nowIso,
      postedBy: actor.appUserId,
      totalValue,
      updatedAt: nowIso,
    })
    .where(and(eq(grrTable.tenantId, actor.tenantId), eq(grrTable.id, id)))

  await auditInventoryEvent(tx, {
    action: 'purchase_return.posted',
    entityType: 'purchase_return',
    entityId: id,
    entityLabel: docNo,
    outletId: gr.outletId,
    actorUserId: actor.appUserId,
    afterData: {
      doc_no: docNo,
      goods_receipt_id: gr.id,
      gr_doc_no: gr.docNo,
      supplier_id: gr.supplierId,
      ppn_amount: headerPpn,
      total_value: totalValue,
      line_count: outcomes.length,
    },
  })

  return {
    id,
    docNo,
    totalValue: canViewCost ? totalValue : null,
    ppnAmount: headerPpn,
    lines: outcomes.map((o) => ({
      lineId: o.lineId,
      lineNo: o.lineNo,
      costValue: canViewCost ? o.costValue : null,
      stockValueDelta: canViewCost ? o.stockValueDelta : null,
      cogsDelta: canViewCost ? o.cogsDelta : null,
    })),
    applied: true,
  }
}

export async function postPurchaseReturn(actor: IdentityAuthActor, id: string): Promise<GrrPostResult> {
  return withTenant(actor.tenantId, (tx) => postGrrCore(tx, actor, id))
}

export async function previewPurchaseReturn(actor: IdentityAuthActor, id: string): Promise<GrrPostResult> {
  return previewInRollback(actor.tenantId, (tx) => postGrrCore(tx, actor, id))
}

export async function listPurchaseReturns(
  actor: IdentityAuthActor,
  filter: { outletId?: string; goodsReceiptId?: string } = {},
): Promise<GrrListRow[]> {
  requireActorPermission(actor, 'inventory.cost_adjust', filter.outletId ? { outletId: filter.outletId } : undefined)
  const canViewCost = actor.permissions.has('inventory.view_cost')
  const scope = scopeOf(actor)
  if (filter.outletId) assertOutletInScope(scope, filter.outletId)
  if (scope !== null && scope.length === 0) return []

  return withTenant(actor.tenantId, async (tx) => {
    const conds = [eq(grrTable.tenantId, actor.tenantId)]
    if (filter.outletId) conds.push(eq(grrTable.outletId, filter.outletId))
    else if (scope !== null) conds.push(inArray(grrTable.outletId, [...scope]))
    if (filter.goodsReceiptId) conds.push(eq(grrTable.goodsReceiptId, filter.goodsReceiptId))

    const rows = await tx
      .select({
        id: grrTable.id,
        docNo: grrTable.docNo,
        status: grrTable.status,
        outletId: grrTable.outletId,
        businessDate: grrTable.businessDate,
        goodsReceiptId: grrTable.goodsReceiptId,
        grDocNo: grTable.docNo,
        supplierId: grrTable.supplierId,
        totalValue: grrTable.totalValue,
      })
      .from(grrTable)
      .innerJoin(grTable, and(eq(grTable.tenantId, grrTable.tenantId), eq(grTable.id, grrTable.goodsReceiptId)))
      .where(and(...conds))
      .orderBy(desc(grrTable.createdAt))
      .limit(200)

    return rows.map((r) => ({
      id: r.id,
      docNo: r.docNo,
      status: r.status as GrrListRow['status'],
      outletId: r.outletId,
      businessDate: r.businessDate,
      goodsReceiptId: r.goodsReceiptId,
      grDocNo: r.grDocNo,
      supplierId: r.supplierId,
      totalValue: canViewCost ? r.totalValue : null,
    }))
  })
}

export async function listGrrPage(
  actor: IdentityAuthActor,
  query: StockDocListQuery,
  deps?: { nowIso?: () => string },
): Promise<PagedRows<GrrListRow>> {
  requireActorPermission(actor, 'inventory.cost_adjust', query.outletId ? { outletId: query.outletId } : undefined)
  const canViewCost = actor.permissions.has('inventory.view_cost')
  const scope = scopeOf(actor)
  if (query.outletId) assertOutletInScope(scope, query.outletId)
  if (scope !== null && scope.length === 0) return { rows: [], total: 0 }
  const pattern = searchPattern(query.q)
  const page = query.page ?? 1

  return withTenant(actor.tenantId, async (tx) => {
    const listWindow = await resolveDocDateWindow(tx, actor.tenantId, scope, query, nowIsoFrom(deps))
    const rows = await tx
      .select({
        id: grrTable.id,
        docNo: grrTable.docNo,
        status: grrTable.status,
        outletId: grrTable.outletId,
        businessDate: grrTable.businessDate,
        goodsReceiptId: grrTable.goodsReceiptId,
        grDocNo: grTable.docNo,
        supplierId: grrTable.supplierId,
        totalValue: grrTable.totalValue,
        total: sql<number>`count(*) OVER ()`.mapWith(Number),
      })
      .from(grrTable)
      .innerJoin(grTable, and(eq(grTable.tenantId, grrTable.tenantId), eq(grTable.id, grrTable.goodsReceiptId)))
      .where(
        and(
          eq(grrTable.tenantId, actor.tenantId),
          scope === null ? sql`true` : inArray(grrTable.outletId, [...scope]),
          query.outletId ? eq(grrTable.outletId, query.outletId) : sql`true`,
          query.status ? eq(grrTable.status, query.status) : sql`true`,
          query.supplierId ? eq(grrTable.supplierId, query.supplierId) : sql`true`,
          gte(grrTable.businessDate, listWindow.dateFrom),
          lte(grrTable.businessDate, listWindow.dateTo),
          pattern
            ? or(
                sql`${grrTable.docNo} ILIKE ${pattern} ESCAPE '\\'`,
                lineSkuMatch('purchase_return_line', 'purchase_return_id', sql`${grrTable.id}`, sql`${grrTable.tenantId}`, pattern),
              )
            : sql`true`,
        ),
      )
      .orderBy(desc(grrTable.businessDate), desc(grrTable.docNo), desc(grrTable.id))
      .limit(STOCK_DOC_PAGE_SIZE)
      .offset((page - 1) * STOCK_DOC_PAGE_SIZE)

    return {
      rows: rows.map(({ total: _total, ...r }) => ({
        id: r.id,
        docNo: r.docNo,
        status: r.status as GrrListRow['status'],
        outletId: r.outletId,
        businessDate: r.businessDate,
        goodsReceiptId: r.goodsReceiptId,
        grDocNo: r.grDocNo,
        supplierId: r.supplierId,
        totalValue: canViewCost ? r.totalValue : null,
      })),
      total: rows[0]?.total ?? 0,
      window: listWindow,
    }
  })
}

export async function getPurchaseReturn(actor: IdentityAuthActor, id: string): Promise<GrrDetail> {
  const canViewCost = actor.permissions.has('inventory.view_cost')
  return withTenant(actor.tenantId, async (tx) => {
    const heads = await tx
      .select({
        id: grrTable.id,
        docNo: grrTable.docNo,
        status: grrTable.status,
        cancelReason: grrTable.cancelReason,
        outletId: grrTable.outletId,
        businessDate: grrTable.businessDate,
        goodsReceiptId: grrTable.goodsReceiptId,
        grDocNo: grTable.docNo,
        supplierId: grrTable.supplierId,
        isPkp: grrTable.isPkp,
        ppnAmount: grrTable.ppnAmount,
        note: grrTable.note,
        totalValue: grrTable.totalValue,
      })
      .from(grrTable)
      .innerJoin(grTable, and(eq(grTable.tenantId, grrTable.tenantId), eq(grTable.id, grrTable.goodsReceiptId)))
      .where(and(eq(grrTable.tenantId, actor.tenantId), eq(grrTable.id, id)))
    const h = heads[0]
    if (!h) fail('admin.stock.err.docNotFound')
    requireActorPermission(actor, 'inventory.cost_adjust', { outletId: h.outletId })

    const lines = await tx
      .select()
      .from(grrLineTable)
      .where(and(eq(grrLineTable.tenantId, actor.tenantId), eq(grrLineTable.purchaseReturnId, id)))
      .orderBy(grrLineTable.lineNo)
    const names = await loadSkuNames(tx, actor.tenantId, lines.map((l) => l.skuId))

    return {
      id: h.id,
      docNo: h.docNo,
      status: h.status as GrrDetail['status'],
      cancelReason: h.cancelReason,
      outletId: h.outletId,
      businessDate: h.businessDate,
      goodsReceiptId: h.goodsReceiptId,
      grDocNo: h.grDocNo,
      supplierId: h.supplierId,
      isPkp: h.isPkp,
      ppnAmount: h.ppnAmount,
      note: h.note,
      totalValue: canViewCost ? h.totalValue : null,
      lines: lines.map((l) => ({
        id: l.id,
        lineNo: l.lineNo,
        grLineId: l.grLineId,
        skuId: l.skuId,
        skuCode: names.get(l.skuId)?.skuCode ?? '',
        productName: names.get(l.skuId)?.productName ?? '',
        uomId: l.uomId,
        qty: l.qty,
        qtyBase: l.qtyBase,
        ppnAlloc: l.ppnAlloc,
        costValue: canViewCost ? l.costValue : null,
        stockValueDelta: canViewCost ? l.stockValueDelta : null,
        cogsDelta: canViewCost ? l.cogsDelta : null,
      })),
    }
  })
}
