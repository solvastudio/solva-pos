import '@tanstack/react-start/server-only'
import { and, desc, eq, gte, inArray, lte, or, sql } from 'drizzle-orm'
import { STOCK_DOC_PAGE_SIZE, type StockDocListQuery } from '~/lib/contracts/inventory'
import { lineSkuMatch, searchPattern, type PagedRows } from './stock-doc-list'
import { resolveDocDateWindow } from './stock-doc-window'
import {
  absQty,
  addMoney,
  addQty,
  cmpQty,
  mulQty,
  negMoney,
  normalizeQty,
  parseQty,
  subMoney,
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
import { remainingOfGrLine, splitFifoSemu } from '../domain/fifo-semu'
import { isNegativeState, planGraLine, type GraLinePlan } from '../domain/gra-plan'
import type { GrAdjustmentQtyMode, GrAdjustmentReason } from '../domain/movement-types'
import { auditInventoryEvent } from './audit'
import { insertCogsAdjustments, type CogsAdjustmentInsert } from './cogs-adjustment.repo'
import { draftDocNo, nextDocNo } from './doc-no'
import { findGrInBalSeqs, sumLaterInQty } from './fifo-semu.repo'
import { outletBusinessDateNow } from './gr-context.repo'
import { listGraLineIdsByGrLine, loadGrLineStates, lockPostedGr, type GrLineWithState } from './gr-line-state.repo'
import { applyMovements, balanceKeyOf, lockStockBalances, type ApplyContext, type MovementIntent } from './ledger.service'
import { assertOutletInScope, scopeOf } from './outlet-scope'
import { grAdjustment as graTable, grAdjustmentLine as graLineTable, goodsReceipt as grTable } from './schema'
import { fail, loadSkuLabels, loadSkuNames, previewInRollback, updateLineMoney } from './stock-doc-common'
import { assertNoOpenStocktake } from './stocktake-guard'
import { resolveStockMinus } from './stock-flags.service'

export interface GraLineInput {
  readonly grLineId: string
  readonly qtyDelta?: string
  readonly qtyBonusDelta?: string
  readonly qtyMode?: GrAdjustmentQtyMode | null
  readonly valueDelta?: number
  readonly ppnDelta?: number
}

export interface GraDraftInput {
  readonly id?: string
  readonly goodsReceiptId: string
  readonly reason: GrAdjustmentReason
  readonly note?: string | null
  readonly lines: readonly GraLineInput[]
}

export interface GraPostLineResult {
  readonly lineId: string
  readonly lineNo: number
  /** All three are null when the actor lacks `inventory.view_cost` (FR-INV-019). */
  readonly costDelta: number | null
  readonly stockValueDelta: number | null
  readonly cogsDelta: number | null
}

export interface GraPostResult {
  readonly id: string
  readonly docNo: string
  readonly totalCostDelta: number | null
  readonly totalPpnDelta: number
  readonly lines: readonly GraPostLineResult[]
  /** false when the document was already POSTED (idempotent call). */
  readonly applied: boolean
}

export interface GraListRow {
  readonly id: string
  readonly docNo: string
  readonly status: 'DRAFT' | 'POSTED' | 'CANCELED'
  readonly outletId: string
  readonly businessDate: string
  readonly goodsReceiptId: string
  readonly grDocNo: string
  readonly reason: GrAdjustmentReason
  readonly totalCostDelta: number | null
}

export interface GraDetailLine {
  readonly id: string
  readonly lineNo: number
  readonly grLineId: string
  readonly skuId: string
  /** Current catalog labels, read regardless of SKU status so old documents stay readable. */
  readonly skuCode: string
  readonly productName: string
  readonly uomId: string
  readonly qtyDelta: string
  readonly qtyBonusDelta: string
  readonly qtyMode: GrAdjustmentQtyMode | null
  readonly valueDelta: number
  readonly ppnDelta: number
  readonly costDelta: number | null
  readonly stockValueDelta: number | null
  readonly cogsDelta: number | null
}

export interface GraDetail {
  readonly id: string
  readonly docNo: string
  readonly status: 'DRAFT' | 'POSTED' | 'CANCELED'
  readonly cancelReason: string | null
  readonly outletId: string
  readonly businessDate: string
  readonly goodsReceiptId: string
  readonly grDocNo: string
  readonly reason: GrAdjustmentReason
  readonly isPkp: boolean
  readonly note: string | null
  readonly totalCostDelta: number | null
  readonly totalPpnDelta: number
  readonly lines: readonly GraDetailLine[]
}

/** One GR line as shown in the GRA/GRR forms: current net quantity, and net cost/PPN when allowed. */
export interface GrLineNetView {
  readonly grLineId: string
  readonly lineNo: number
  readonly skuId: string
  /** Current catalog labels, read regardless of SKU status so old receipts stay readable. */
  readonly skuCode: string
  readonly productName: string
  readonly uomId: string
  readonly uomCode: string
  readonly baseUomCode: string
  readonly conversionFactor: string
  readonly taxable: boolean
  readonly qty: string
  readonly qtyBonus: string
  readonly qtyBase: string
  readonly netQtyBase: string
  readonly netCostValue: number | null
  readonly netPpn: number | null
}

interface NormalizedGraLine {
  readonly grLine: GrLineWithState
  readonly qtyDelta: Qty
  readonly qtyBonusDelta: Qty
  readonly qtyDeltaBase: Qty
  readonly qtyMode: GrAdjustmentQtyMode | null
  readonly valueDelta: Money
  readonly ppnDelta: Money
}

/** Applies the per-reason rules of BR-STK-039/040. Returns null for a line without any change. */
function normalizeGraLine(
  reason: GrAdjustmentReason,
  input: GraLineInput,
  grLine: GrLineWithState,
): NormalizedGraLine | null {
  const qtyDelta = parseQty(input.qtyDelta ?? '0')
  const qtyBonusDelta = parseQty(input.qtyBonusDelta ?? '0')
  const valueDelta = toMoney(input.valueDelta ?? 0)
  const ppnDelta = toMoney(input.ppnDelta ?? 0)
  const qtyZero = cmpQty(qtyDelta, ZERO_QTY) === 0 && cmpQty(qtyBonusDelta, ZERO_QTY) === 0
  if (qtyZero && valueDelta === 0 && ppnDelta === 0) return null

  const allowsQty = reason === 'KOREKSI_QTY'
  const allowsPpn = reason === 'KOREKSI_PPN'
  const allowsValue = reason !== 'KOREKSI_PPN'
  if ((!allowsQty && !qtyZero) || (!allowsPpn && ppnDelta !== 0) || (!allowsValue && valueDelta !== 0)) {
    fail('admin.stock.err.reasonValueSign')
  }
  if (reason === 'BIAYA_SUSULAN' && valueDelta < 0) fail('admin.stock.err.reasonValueSign')
  if (reason === 'REBATE' && valueDelta > 0) fail('admin.stock.err.reasonValueSign')
  if (allowsPpn && !grLine.taxable) fail('admin.stock.err.ppnCorrectionNonTaxable')

  const paidSign = cmpQty(qtyDelta, ZERO_QTY)
  const bonusSign = cmpQty(qtyBonusDelta, ZERO_QTY)
  if (paidSign * bonusSign < 0) fail('admin.stock.err.qtyDeltaMixedSign')
  let qtyMode: GrAdjustmentQtyMode | null = null
  if (paidSign !== 0) {
    if (!input.qtyMode) fail('admin.stock.err.qtyModeRequired')
    qtyMode = input.qtyMode
    if (qtyMode === 'UNIT_PRICE' && cmpQty(grLine.qtyBase, ZERO_QTY) <= 0) {
      fail('admin.stock.err.unitPriceNeedsPaidQty')
    }
  }
  const qtyDeltaBase = mulQty(addQty(qtyDelta, qtyBonusDelta), grLine.conversionFactor)
  return { grLine, qtyDelta, qtyBonusDelta, qtyDeltaBase, qtyMode, valueDelta, ppnDelta }
}

/** Normalizes every input line; rejects unknown or duplicate GR lines; drops empty lines. */
function normalizeGraLines(
  reason: GrAdjustmentReason,
  inputs: readonly GraLineInput[],
  grLines: readonly GrLineWithState[],
): NormalizedGraLine[] {
  const byId = new Map(grLines.map((l) => [l.id, l] as const))
  const seen = new Set<string>()
  const out: NormalizedGraLine[] = []
  for (const input of inputs) {
    const grLine = byId.get(input.grLineId)
    if (!grLine || seen.has(input.grLineId)) fail('admin.stock.err.docNotFound')
    seen.add(input.grLineId)
    const n = normalizeGraLine(reason, input, grLine)
    if (n) out.push(n)
  }
  if (out.length === 0) fail('admin.stock.err.docNeedsLine')
  return out
}

function maskLines(
  canViewCost: boolean,
  lines: readonly { lineId: string; lineNo: number; costDelta: number | null; stockValueDelta: number | null; cogsDelta: number | null }[],
): GraPostLineResult[] {
  return lines.map((l) => ({
    lineId: l.lineId,
    lineNo: l.lineNo,
    costDelta: canViewCost ? l.costDelta : null,
    stockValueDelta: canViewCost ? l.stockValueDelta : null,
    cogsDelta: canViewCost ? l.cogsDelta : null,
  }))
}

/** Saves or updates a DRAFT GR adjustment (`GRA`). */
export async function saveGraDraft(
  actor: IdentityAuthActor,
  input: GraDraftInput,
): Promise<{ id: string; docNo: string }> {
  return withTenant(actor.tenantId, async (tx) => {
    const gr = await lockPostedGr(tx, actor.tenantId, input.goodsReceiptId)
    requireActorPermission(actor, 'inventory.cost_adjust', { outletId: gr.outletId })
    if (input.reason === 'KOREKSI_PPN' && !gr.supplierIsPkp) fail('admin.stock.err.ppnSupplierNotPkp')

    const grLines = await loadGrLineStates(tx, actor.tenantId, gr.id)
    const lines = normalizeGraLines(input.reason, input.lines, grLines)
    const nowIso = new Date().toISOString()
    const bd = await outletBusinessDateNow(tx, actor.tenantId, gr.outletId, nowIso)
    const note = input.note?.trim() ? input.note.trim() : null

    let id: string
    let docNo: string
    if (input.id) {
      const res = await tx.execute<{ id: string; outlet_id: string; status: string; doc_no: string }>(sql`
        SELECT id, outlet_id, status, doc_no FROM gr_adjustment
        WHERE tenant_id = ${actor.tenantId}::uuid AND id = ${input.id}::uuid
        FOR UPDATE`)
      const cur = res.rows[0]
      if (!cur) fail('admin.stock.err.docNotFound')
      if (cur.status === 'POSTED') fail('admin.stock.err.docAlreadyPosted')
      if (gr.outletId !== cur.outlet_id) fail('admin.stock.err.outletInvalid')
      id = cur.id
      docNo = cur.doc_no

      await tx
        .delete(graLineTable)
        .where(and(eq(graLineTable.tenantId, actor.tenantId), eq(graLineTable.grAdjustmentId, id)))
      await tx
        .update(graTable)
        .set({
          goodsReceiptId: gr.id,
          reason: input.reason,
          isPkp: gr.isPkp,
          note,
          businessDate: bd,
          updatedAt: nowIso,
        })
        .where(and(eq(graTable.tenantId, actor.tenantId), eq(graTable.id, id)))
    } else {
      id = idGen.newId()
      docNo = draftDocNo()
      await tx.insert(graTable).values({
        id,
        tenantId: actor.tenantId,
        outletId: gr.outletId,
        docNo,
        status: 'DRAFT',
        businessDate: bd,
        createdBy: actor.appUserId,
        note,
        goodsReceiptId: gr.id,
        reason: input.reason,
        isPkp: gr.isPkp,
      })
    }

    await tx.insert(graLineTable).values(
      lines.map((l, idx) => ({
        id: idGen.newId(),
        tenantId: actor.tenantId,
        grAdjustmentId: id,
        lineNo: idx + 1,
        grLineId: l.grLine.id,
        skuId: l.grLine.skuId,
        uomId: l.grLine.uomId,
        conversionFactor: l.grLine.conversionFactor,
        qtyDelta: l.qtyDelta,
        qtyBonusDelta: l.qtyBonusDelta,
        qtyDeltaBase: l.qtyDeltaBase,
        qtyMode: l.qtyMode,
        valueDelta: l.valueDelta,
        ppnDelta: l.ppnDelta,
      })),
    )

    return { id, docNo }
  })
}

interface GraLineOutcome {
  readonly lineId: string
  readonly lineNo: number
  readonly qtyValue: Money
  readonly costDelta: Money
  readonly stockValueDelta: Money
  readonly cogsDelta: Money
}

/**
 * Ledger part of one GRA line: the quantity movement (IN or OUT_VALUE) with its value, then the remaining value change
 * split by pseudo-FIFO into a REVALUE of goods still in stock and a COGS part for goods already gone (BR-HPP-009).
 */
async function applyGraLineLedger(
  tx: TenantTx,
  args: {
    readonly tenantId: string
    readonly ctx: ApplyContext
    readonly base: { outletId: string; sourceType: 'GRA_LINE'; occurredAt: string; businessDate: string; order: number }
    readonly line: NormalizedGraLine
    readonly lineId: string
    readonly plan: GraLinePlan
    readonly label: string
    /** `bal_seq` of the GR line's GR_IN movement; `null` when it is missing. */
    readonly anchor: number | null
    /** GRA line ids of the same GR line, excluded from the later inbound sum. */
    readonly excludeSourceIds: readonly string[]
  },
): Promise<{ stockPart: Money; cogsPart: Money }> {
  const { tenantId, ctx, base, line: l, lineId, plan, anchor, excludeSourceIds } = args
  const skuId = l.grLine.skuId
  const outletId = base.outletId
  const currentBalance = async () =>
    (await lockStockBalances(tx, tenantId, [{ outletId, skuId }])).get(balanceKeyOf(outletId, skuId))!
  let stockPart = toMoney(0)
  let cogsPart = toMoney(0)

  const deltaSign = cmpQty(l.qtyDeltaBase, ZERO_QTY)
  if (deltaSign !== 0) {
    let intent: MovementIntent
    if (deltaSign > 0) {
      intent = {
        ...base,
        skuId,
        kind: 'IN',
        qty: l.qtyDeltaBase,
        valueIn: plan.movementValue,
        costBasisHint: 'DECLARED',
        movementType: 'GR_ADJUSTMENT',
        sourceId: lineId,
      }
    } else {
      const out = absQty(l.qtyDeltaBase)
      const bal = await currentBalance()
      if (cmpQty(bal.qty, out) < 0) {
        throw new AppError('VALIDATION_FAILED', 'admin.stock.err.insufficientStock', {
          params: { item: args.label, available: bal.qty },
        })
      }
      intent = {
        ...base,
        skuId,
        kind: 'OUT_VALUE',
        qty: out,
        valueIn: negMoney(plan.movementValue),
        movementType: 'GR_ADJUSTMENT',
        sourceId: lineId,
      }
    }
    const r = await applyMovements(tx, ctx, [intent])
    stockPart = addMoney(stockPart, r.applied[0]!.valueDelta)
    cogsPart = addMoney(cogsPart, r.applied[0]!.residual)
  }

  const v = subMoney(plan.costDelta, plan.movementValue)
  if (v === 0) return { stockPart, cogsPart }

  if (anchor === null) throw new Error(`GR_IN movement missing for goods receipt line ${l.grLine.id}`)
  const laterIn = await sumLaterInQty(tx, tenantId, { outletId, skuId, afterBalSeq: anchor, excludeSourceIds })
  const remaining = remainingOfGrLine((await currentBalance()).qty, laterIn, plan.next.netQtyBase)
  const { inStock, gone } = splitFifoSemu(v, remaining, plan.next.netQtyBase)
  if (inStock !== 0) {
    const r = await applyMovements(tx, ctx, [
      {
        ...base,
        skuId,
        kind: 'REVALUE',
        qty: ZERO_QTY,
        valueIn: inStock,
        movementType: 'VALUE_ADJUSTMENT',
        sourceId: lineId,
      },
    ])
    stockPart = addMoney(stockPart, r.applied[0]!.valueDelta)
    cogsPart = addMoney(cogsPart, r.applied[0]!.residual)
  }
  return { stockPart, cogsPart: addMoney(cogsPart, gone) }
}

async function postGraCore(tx: TenantTx, actor: IdentityAuthActor, id: string): Promise<GraPostResult> {
  const canViewCost = actor.permissions.has('inventory.view_cost')
  const headRes = await tx.execute<{
    id: string
    outlet_id: string
    status: string
    doc_no: string
    goods_receipt_id: string
    reason: GrAdjustmentReason
    total_cost_delta: string | number
    total_ppn_delta: string | number
  }>(sql`
    SELECT id, outlet_id, status, doc_no, goods_receipt_id, reason, total_cost_delta, total_ppn_delta
    FROM gr_adjustment
    WHERE tenant_id = ${actor.tenantId}::uuid AND id = ${id}::uuid
    FOR UPDATE`)
  const head = headRes.rows[0]
  if (!head) fail('admin.stock.err.docNotFound')
  requireActorPermission(actor, 'inventory.cost_adjust', { outletId: head.outlet_id })

  const storedRows = await tx
    .select()
    .from(graLineTable)
    .where(and(eq(graLineTable.tenantId, actor.tenantId), eq(graLineTable.grAdjustmentId, id)))
    .orderBy(graLineTable.lineNo)

  if (head.status === 'POSTED') {
    return {
      id,
      docNo: head.doc_no,
      totalCostDelta: canViewCost ? Number(head.total_cost_delta) : null,
      totalPpnDelta: Number(head.total_ppn_delta),
      lines: maskLines(
        canViewCost,
        storedRows.map((r) => ({
          lineId: r.id,
          lineNo: r.lineNo,
          costDelta: r.costDelta,
          stockValueDelta: r.stockValueDelta,
          cogsDelta: r.cogsDelta,
        })),
      ),
      applied: false,
    }
  }

  const gr = await lockPostedGr(tx, actor.tenantId, head.goods_receipt_id)
  if (head.reason === 'KOREKSI_PPN' && !gr.supplierIsPkp) fail('admin.stock.err.ppnSupplierNotPkp')
  if (storedRows.length === 0) fail('admin.stock.err.emptyDocNotPostable')

  const grLines = await loadGrLineStates(tx, actor.tenantId, gr.id)
  const normalized = normalizeGraLines(
    head.reason,
    storedRows.map((r) => ({
      grLineId: r.grLineId,
      qtyDelta: r.qtyDelta,
      qtyBonusDelta: r.qtyBonusDelta,
      qtyMode: (r.qtyMode as GrAdjustmentQtyMode | null) ?? null,
      valueDelta: r.valueDelta,
      ppnDelta: r.ppnDelta,
    })),
    grLines,
  )
  const storedByGrLine = new Map(storedRows.map((r) => [r.grLineId, r] as const))
  const paired = normalized.map((l) => ({ stored: storedByGrLine.get(l.grLine.id)!, l }))

  const qtySkuIds = paired.filter((p) => cmpQty(p.l.qtyDeltaBase, ZERO_QTY) !== 0).map((p) => p.l.grLine.skuId)
  await assertNoOpenStocktake(tx, actor.tenantId, gr.outletId, qtySkuIds)

  const uniqueSkuIds = [...new Set(paired.map((p) => p.l.grLine.skuId))]
  await lockStockBalances(
    tx,
    actor.tenantId,
    uniqueSkuIds.map((skuId) => ({ outletId: gr.outletId, skuId })),
  )
  const labels = await loadSkuLabels(tx, actor.tenantId, uniqueSkuIds)

  const nowIso = new Date().toISOString()
  const bd = await outletBusinessDateNow(tx, actor.tenantId, gr.outletId, nowIso)
  const docNo = await nextDocNo(tx, {
    tenantId: actor.tenantId,
    outletId: gr.outletId,
    kind: 'GRA',
    businessDate: bd,
  })

  // GRA sums the inbound residual into the line's own COGS row, so the ledger must not write a second one (BR-HPP-013).
  const ctx = { tenantId: actor.tenantId, actorId: actor.appUserId, processedAt: nowIso, inboundResidualByCaller: true }
  const base = { outletId: gr.outletId, sourceType: 'GRA_LINE' as const, occurredAt: nowIso, businessDate: bd, order: 1 }

  // Neither the GR_IN anchors nor the GRA line ids change while lines are posted, so they are read once.
  const anchors = await findGrInBalSeqs(
    tx,
    actor.tenantId,
    gr.outletId,
    paired.map((p) => ({ grLineId: p.l.grLine.id, skuId: p.l.grLine.skuId })),
  )
  const graLineIdsByGrLine = await listGraLineIdsByGrLine(
    tx,
    actor.tenantId,
    paired.map((p) => p.l.grLine.id),
  )

  const outcomes: GraLineOutcome[] = []
  const cogsRows: CogsAdjustmentInsert[] = []
  // Lines stay sequential: the pseudo-FIFO split of one line depends on the ledger after the previous line.
  for (const { stored, l } of paired) {
    const plan = planGraLine(
      {
        state: l.grLine.state,
        conversionFactor: l.grLine.conversionFactor,
        grQtyBase: l.grLine.qtyBase,
        lineNet: l.grLine.lineNet,
        docDiscountAlloc: l.grLine.docDiscountAlloc,
        qtyDelta: l.qtyDelta,
        qtyBonusDelta: l.qtyBonusDelta,
        qtyDeltaBase: l.qtyDeltaBase,
        qtyMode: l.qtyMode,
        valueDelta: l.valueDelta,
        ppnDelta: l.ppnDelta,
      },
      gr.isPkp,
    )
    if (isNegativeState(plan.next)) fail('admin.stock.err.grLineNetNegative')

    const { stockPart, cogsPart } = await applyGraLineLedger(tx, {
      tenantId: actor.tenantId,
      ctx,
      base,
      line: l,
      lineId: stored.id,
      plan,
      label: labels.get(l.grLine.skuId) ?? l.grLine.skuId,
      anchor: anchors.get(l.grLine.id) ?? null,
      excludeSourceIds: graLineIdsByGrLine.get(l.grLine.id) ?? [],
    })
    if (addMoney(stockPart, cogsPart) !== plan.costDelta) throw new Error('GRA invariant violated')

    outcomes.push({
      lineId: stored.id,
      lineNo: stored.lineNo,
      qtyValue: plan.qtyValue,
      costDelta: plan.costDelta,
      stockValueDelta: stockPart,
      cogsDelta: cogsPart,
    })
    if (cogsPart !== 0) {
      cogsRows.push({
        id: idGen.newId(),
        tenantId: actor.tenantId,
        outletId: gr.outletId,
        skuId: l.grLine.skuId,
        processedAt: nowIso,
        occurredAt: nowIso,
        businessDate: bd,
        amount: cogsPart,
        sourceType: 'GRA_LINE',
        sourceId: stored.id,
        createdBy: actor.appUserId,
      })
    }
  }
  const totalCostDelta = outcomes.reduce((acc, o) => addMoney(acc, o.costDelta), toMoney(0))
  const totalPpnDelta = paired.reduce((acc, p) => addMoney(acc, p.l.ppnDelta), toMoney(0))

  await updateLineMoney(
    tx,
    actor.tenantId,
    'gr_adjustment_line',
    ['qty_value', 'cost_delta', 'stock_value_delta', 'cogs_delta'],
    outcomes.map((o) => ({ id: o.lineId, values: [o.qtyValue, o.costDelta, o.stockValueDelta, o.cogsDelta] })),
  )

  await insertCogsAdjustments(tx, cogsRows)

  await tx
    .update(graTable)
    .set({
      status: 'POSTED',
      docNo,
      businessDate: bd,
      postedAt: nowIso,
      postedBy: actor.appUserId,
      isPkp: gr.isPkp,
      totalCostDelta,
      totalPpnDelta,
      updatedAt: nowIso,
    })
    .where(and(eq(graTable.tenantId, actor.tenantId), eq(graTable.id, id)))

  if (qtySkuIds.length > 0) {
    await resolveStockMinus(tx, {
      tenantId: actor.tenantId,
      outletId: gr.outletId,
      skuIds: [...new Set(qtySkuIds)],
    })
  }

  await auditInventoryEvent(tx, {
    action: 'gr_adjustment.posted',
    entityType: 'gr_adjustment',
    entityId: id,
    entityLabel: docNo,
    outletId: gr.outletId,
    actorUserId: actor.appUserId,
    afterData: {
      doc_no: docNo,
      goods_receipt_id: gr.id,
      gr_doc_no: gr.docNo,
      reason: head.reason,
      total_cost_delta: totalCostDelta,
      total_ppn_delta: totalPpnDelta,
      line_count: outcomes.length,
    },
  })

  return {
    id,
    docNo,
    totalCostDelta: canViewCost ? totalCostDelta : null,
    totalPpnDelta,
    lines: maskLines(canViewCost, outcomes),
    applied: true,
  }
}

/** Posts a GR adjustment (BR-STK-039/040, FLOW-30). Idempotent for an already POSTED document. */
export async function postGrAdjustment(actor: IdentityAuthActor, id: string): Promise<GraPostResult> {
  return withTenant(actor.tenantId, (tx) => postGraCore(tx, actor, id))
}

/**
 * Runs the full posting inside a transaction and rolls it back, returning the computed split per line
 * (DESIGN SCR-A15 posting dialog). Nothing is written.
 */
export async function previewGrAdjustment(actor: IdentityAuthActor, id: string): Promise<GraPostResult> {
  return previewInRollback(actor.tenantId, (tx) => postGraCore(tx, actor, id))
}

export async function listGrAdjustments(
  actor: IdentityAuthActor,
  filter?: { outletId?: string; goodsReceiptId?: string },
): Promise<GraListRow[]> {
  requireActorPermission(actor, 'inventory.cost_adjust')
  const scope = scopeOf(actor)
  if (filter?.outletId) assertOutletInScope(scope, filter.outletId)
  if (scope !== null && scope.length === 0) return []
  const canViewCost = actor.permissions.has('inventory.view_cost')
  return withTenant(actor.tenantId, async (tx) => {
    const rows = await tx
      .select({
        id: graTable.id,
        docNo: graTable.docNo,
        status: graTable.status,
        outletId: graTable.outletId,
        businessDate: graTable.businessDate,
        goodsReceiptId: graTable.goodsReceiptId,
        grDocNo: grTable.docNo,
        reason: graTable.reason,
        totalCostDelta: graTable.totalCostDelta,
      })
      .from(graTable)
      .innerJoin(grTable, and(eq(grTable.tenantId, graTable.tenantId), eq(grTable.id, graTable.goodsReceiptId)))
      .where(
        and(
          eq(graTable.tenantId, actor.tenantId),
          filter?.outletId ? eq(graTable.outletId, filter.outletId) : sql`true`,
          filter?.goodsReceiptId ? eq(graTable.goodsReceiptId, filter.goodsReceiptId) : sql`true`,
          scope === null ? sql`true` : inArray(graTable.outletId, [...scope]),
        ),
      )
      .orderBy(desc(graTable.businessDate), desc(graTable.docNo))
    return rows.map((r) => ({
      id: r.id,
      docNo: r.docNo,
      status: r.status as GraListRow['status'],
      outletId: r.outletId,
      businessDate: r.businessDate,
      goodsReceiptId: r.goodsReceiptId,
      grDocNo: r.grDocNo,
      reason: r.reason as GrAdjustmentReason,
      totalCostDelta: canViewCost ? r.totalCostDelta : null,
    }))
  })
}

export async function listGraPage(
  actor: IdentityAuthActor,
  query: StockDocListQuery,
  deps?: { nowIso?: () => string },
): Promise<PagedRows<GraListRow>> {
  requireActorPermission(actor, 'inventory.cost_adjust')
  const scope = scopeOf(actor)
  if (query.outletId) assertOutletInScope(scope, query.outletId)
  if (scope !== null && scope.length === 0) return { rows: [], total: 0 }
  const canViewCost = actor.permissions.has('inventory.view_cost')
  const pattern = searchPattern(query.q)
  const page = query.page ?? 1
  return withTenant(actor.tenantId, async (tx) => {
    const listWindow = await resolveDocDateWindow(tx, actor.tenantId, scope, query, nowIsoFrom(deps))
    const rows = await tx
      .select({
        id: graTable.id,
        docNo: graTable.docNo,
        status: graTable.status,
        outletId: graTable.outletId,
        businessDate: graTable.businessDate,
        goodsReceiptId: graTable.goodsReceiptId,
        grDocNo: grTable.docNo,
        reason: graTable.reason,
        totalCostDelta: graTable.totalCostDelta,
        total: sql<number>`count(*) OVER ()`.mapWith(Number),
      })
      .from(graTable)
      .innerJoin(grTable, and(eq(grTable.tenantId, graTable.tenantId), eq(grTable.id, graTable.goodsReceiptId)))
      .where(
        and(
          eq(graTable.tenantId, actor.tenantId),
          scope === null ? sql`true` : inArray(graTable.outletId, [...scope]),
          query.outletId ? eq(graTable.outletId, query.outletId) : sql`true`,
          query.status ? eq(graTable.status, query.status) : sql`true`,
          query.supplierId ? eq(grTable.supplierId, query.supplierId) : sql`true`,
          gte(graTable.businessDate, listWindow.dateFrom),
          lte(graTable.businessDate, listWindow.dateTo),
          pattern
            ? or(
                sql`${graTable.docNo} ILIKE ${pattern} ESCAPE '\\'`,
                lineSkuMatch('gr_adjustment_line', 'gr_adjustment_id', sql`${graTable.id}`, sql`${graTable.tenantId}`, pattern),
              )
            : sql`true`,
        ),
      )
      .orderBy(desc(graTable.businessDate), desc(graTable.docNo), desc(graTable.id))
      .limit(STOCK_DOC_PAGE_SIZE)
      .offset((page - 1) * STOCK_DOC_PAGE_SIZE)
    return {
      rows: rows.map(({ total: _total, ...r }) => ({
        id: r.id,
        docNo: r.docNo,
        status: r.status as GraListRow['status'],
        outletId: r.outletId,
        businessDate: r.businessDate,
        goodsReceiptId: r.goodsReceiptId,
        grDocNo: r.grDocNo,
        reason: r.reason as GrAdjustmentReason,
        totalCostDelta: canViewCost ? r.totalCostDelta : null,
      })),
      total: rows[0]?.total ?? 0,
      window: listWindow,
    }
  })
}

export async function getGrAdjustment(actor: IdentityAuthActor, id: string): Promise<GraDetail> {
  const canViewCost = actor.permissions.has('inventory.view_cost')
  return withTenant(actor.tenantId, async (tx) => {
    const heads = await tx
      .select({
        id: graTable.id,
        docNo: graTable.docNo,
        status: graTable.status,
        cancelReason: graTable.cancelReason,
        outletId: graTable.outletId,
        businessDate: graTable.businessDate,
        goodsReceiptId: graTable.goodsReceiptId,
        grDocNo: grTable.docNo,
        reason: graTable.reason,
        isPkp: graTable.isPkp,
        note: graTable.note,
        totalCostDelta: graTable.totalCostDelta,
        totalPpnDelta: graTable.totalPpnDelta,
      })
      .from(graTable)
      .innerJoin(grTable, and(eq(grTable.tenantId, graTable.tenantId), eq(grTable.id, graTable.goodsReceiptId)))
      .where(and(eq(graTable.tenantId, actor.tenantId), eq(graTable.id, id)))
    const h = heads[0]
    if (!h) fail('admin.stock.err.docNotFound')
    requireActorPermission(actor, 'inventory.cost_adjust', { outletId: h.outletId })

    const lines = await tx
      .select()
      .from(graLineTable)
      .where(and(eq(graLineTable.tenantId, actor.tenantId), eq(graLineTable.grAdjustmentId, id)))
      .orderBy(graLineTable.lineNo)
    const names = await loadSkuNames(tx, actor.tenantId, lines.map((l) => l.skuId))

    return {
      id: h.id,
      docNo: h.docNo,
      status: h.status as GraDetail['status'],
      cancelReason: h.cancelReason,
      outletId: h.outletId,
      businessDate: h.businessDate,
      goodsReceiptId: h.goodsReceiptId,
      grDocNo: h.grDocNo,
      reason: h.reason as GrAdjustmentReason,
      isPkp: h.isPkp,
      note: h.note,
      totalCostDelta: canViewCost ? h.totalCostDelta : null,
      totalPpnDelta: h.totalPpnDelta,
      lines: lines.map((l) => ({
        id: l.id,
        lineNo: l.lineNo,
        grLineId: l.grLineId,
        skuId: l.skuId,
        skuCode: names.get(l.skuId)?.skuCode ?? '',
        productName: names.get(l.skuId)?.productName ?? '',
        uomId: l.uomId,
        qtyDelta: l.qtyDelta,
        qtyBonusDelta: l.qtyBonusDelta,
        qtyMode: (l.qtyMode as GrAdjustmentQtyMode | null) ?? null,
        valueDelta: l.valueDelta,
        ppnDelta: l.ppnDelta,
        costDelta: canViewCost ? l.costDelta : null,
        stockValueDelta: canViewCost ? l.stockValueDelta : null,
        cogsDelta: canViewCost ? l.cogsDelta : null,
      })),
    }
  })
}

export async function listGrLineNetStates(actor: IdentityAuthActor, goodsReceiptId: string): Promise<GrLineNetView[]> {
  const canViewCost = actor.permissions.has('inventory.view_cost')
  return withTenant(actor.tenantId, async (tx) => {
    const grRes = await tx.execute<{ outlet_id: string; status: string }>(sql`
      SELECT outlet_id, status FROM goods_receipt
      WHERE tenant_id = ${actor.tenantId}::uuid AND id = ${goodsReceiptId}::uuid`)
    const gr = grRes.rows[0]
    if (!gr) fail('admin.stock.err.docNotFound')
    if (gr.status !== 'POSTED') fail('admin.stock.err.grNotPosted')
    requireActorPermission(actor, 'inventory.cost_adjust', { outletId: gr.outlet_id })

    const lines = await loadGrLineStates(tx, actor.tenantId, goodsReceiptId)
    return lines.map((l) => ({
      grLineId: l.id,
      lineNo: l.lineNo,
      skuId: l.skuId,
      skuCode: l.skuCode,
      productName: l.productName,
      uomId: l.uomId,
      uomCode: l.uomCode,
      baseUomCode: l.baseUomCode,
      conversionFactor: normalizeQty(l.conversionFactor),
      taxable: l.taxable,
      qty: normalizeQty(l.qty),
      qtyBonus: normalizeQty(l.qtyBonus),
      qtyBase: normalizeQty(l.qtyBase),
      netQtyBase: normalizeQty(l.state.netQtyBase),
      netCostValue: canViewCost ? l.state.netCostValue : null,
      netPpn: canViewCost ? l.state.netPpn : null,
    }))
  })
}
