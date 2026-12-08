import '@tanstack/react-start/server-only'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import {
  addMoney,
  addQty,
  cmpQty,
  mulQty,
  negMoney,
  normalizeQty,
  parseQty,
  proRate,
  subMoney,
  toMoney,
  type Money,
  type Qty,
} from '~/lib/kernel'
import { runtimeIdGenerator as idGen } from '~/lib/runtime-id'
import { requireActorPermission, type IdentityAuthActor } from '~/modules/identity/public'
import { AppError } from '~/server/error-classify'
import { withTenant, type TenantTx } from '~/server/db'
import { ZERO_QTY } from '../domain/costing'
import { effectiveCostOf, remainingOfGrLine, splitFifoSemu, type GrLineNetState } from '../domain/fifo-semu'
import type { GrAdjustmentQtyMode, GrAdjustmentReason } from '../domain/movement-types'
import { auditInventoryEvent } from './audit'
import { insertCogsAdjustments, type CogsAdjustmentInsert } from './cogs-adjustment.repo'
import { draftDocNo, nextDocNo } from './doc-no'
import { findGrInBalSeq, sumLaterInQty } from './fifo-semu.repo'
import { outletBusinessDateNow } from './gr-context.repo'
import { listGraLineIdsForGrLine, loadGrLineStates, lockPostedGr, type GrLineWithState } from './gr-line-state.repo'
import { applyMovements, balanceKeyOf, lockStockBalances, type MovementIntent } from './ledger.service'
import { assertOutletInScope, scopeOf } from './outlet-scope'
import { grAdjustment as graTable, grAdjustmentLine as graLineTable, goodsReceipt as grTable } from './schema'
import { DryRunRollback, loadSkuLabels } from './stock-doc-common'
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
  readonly status: 'DRAFT' | 'POSTED'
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
  readonly status: 'DRAFT' | 'POSTED'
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

function fail(key: string): never {
  throw new AppError('VALIDATION_FAILED', key)
}

function absQty(q: Qty): Qty {
  return q.startsWith('-') ? parseQty(q.slice(1)) : q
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

  const currentBalance = async (skuId: string) =>
    (await lockStockBalances(tx, actor.tenantId, [{ outletId: gr.outletId, skuId }])).get(
      balanceKeyOf(gr.outletId, skuId),
    )!
  // GRA sums the inbound residual into the line's own COGS row, so the ledger must not write a second one (BR-HPP-013).
  const ctx = { tenantId: actor.tenantId, actorId: actor.appUserId, processedAt: nowIso, inboundResidualByCaller: true }
  const base = { outletId: gr.outletId, sourceType: 'GRA_LINE' as const, occurredAt: nowIso, businessDate: bd, order: 1 }

  const outcomes: Array<{
    readonly lineId: string
    readonly lineNo: number
    readonly qtyValue: Money
    readonly costDelta: Money
    readonly stockValueDelta: Money
    readonly cogsDelta: Money
  }> = []
  const cogsRows: CogsAdjustmentInsert[] = []
  let totalCostDelta: Money = toMoney(0)
  let totalPpnDelta: Money = toMoney(0)

  for (const { stored, l } of paired) {
    const lineId = stored.id
    const s0: GrLineNetState = l.grLine.state
    const paidBase = mulQty(l.qtyDelta, l.grLine.conversionFactor)
    const bonusBase = mulQty(l.qtyBonusDelta, l.grLine.conversionFactor)
    const qtyValue: Money =
      l.qtyMode === 'UNIT_PRICE' && cmpQty(paidBase, ZERO_QTY) !== 0
        ? proRate(subMoney(l.grLine.lineNet, l.grLine.docDiscountAlloc), paidBase, l.grLine.qtyBase)
        : toMoney(0)
    const costDelta = addMoney(addMoney(l.valueDelta, qtyValue), gr.isPkp ? toMoney(0) : l.ppnDelta)
    const s1: GrLineNetState = {
      netQtyBase: addQty(s0.netQtyBase, l.qtyDeltaBase),
      netCostValue: addMoney(s0.netCostValue, costDelta),
      netPpn: addMoney(s0.netPpn, l.ppnDelta),
    }
    if (cmpQty(s1.netQtyBase, ZERO_QTY) < 0 || s1.netCostValue < 0 || s1.netPpn < 0) {
      fail('admin.stock.err.grLineNetNegative')
    }

    let stockPart: Money = toMoney(0)
    let cogsPart: Money = toMoney(0)
    let movementValue: Money = toMoney(0)
    const deltaSign = cmpQty(l.qtyDeltaBase, ZERO_QTY)
    if (deltaSign !== 0) {
      const totalPartBase = addQty(l.qtyMode === 'TOTAL' ? paidBase : ZERO_QTY, bonusBase)
      const tSign = cmpQty(totalPartBase, ZERO_QTY)
      const tqAbs = tSign === 0 ? toMoney(0) : effectiveCostOf(s0, absQty(totalPartBase))
      const tqValue = tSign < 0 ? negMoney(tqAbs) : tqAbs
      movementValue = addMoney(qtyValue, tqValue)
      let intent: MovementIntent
      if (deltaSign > 0) {
        intent = {
          ...base,
          skuId: l.grLine.skuId,
          kind: 'IN',
          qty: l.qtyDeltaBase,
          valueIn: movementValue,
          costBasisHint: 'DECLARED',
          movementType: 'GR_ADJUSTMENT',
          sourceId: lineId,
        }
      } else {
        const out = absQty(l.qtyDeltaBase)
        const bal = await currentBalance(l.grLine.skuId)
        if (cmpQty(bal.qty, out) < 0) {
          throw new AppError('VALIDATION_FAILED', 'admin.stock.err.insufficientStock', {
            params: { item: labels.get(l.grLine.skuId) ?? l.grLine.skuId, available: bal.qty },
          })
        }
        intent = {
          ...base,
          skuId: l.grLine.skuId,
          kind: 'OUT_VALUE',
          qty: out,
          valueIn: negMoney(movementValue),
          movementType: 'GR_ADJUSTMENT',
          sourceId: lineId,
        }
      }
      const r = await applyMovements(tx, ctx, [intent])
      stockPart = addMoney(stockPart, r.applied[0]!.valueDelta)
      cogsPart = addMoney(cogsPart, r.applied[0]!.residual)
    }

    const v = subMoney(costDelta, movementValue)
    if (v !== 0) {
      const anchor = await findGrInBalSeq(tx, actor.tenantId, l.grLine.id, l.grLine.skuId)
      if (anchor === null) throw new Error(`GR_IN movement missing for goods receipt line ${l.grLine.id}`)
      const excludeSourceIds = await listGraLineIdsForGrLine(tx, actor.tenantId, l.grLine.id)
      const laterIn = await sumLaterInQty(tx, actor.tenantId, {
        outletId: gr.outletId,
        skuId: l.grLine.skuId,
        afterBalSeq: anchor,
        excludeSourceIds,
      })
      const bal = await currentBalance(l.grLine.skuId)
      const remaining = remainingOfGrLine(bal.qty, laterIn, s1.netQtyBase)
      const { inStock, gone } = splitFifoSemu(v, remaining, s1.netQtyBase)
      if (inStock !== 0) {
        const r = await applyMovements(tx, ctx, [
          {
            ...base,
            skuId: l.grLine.skuId,
            kind: 'REVALUE',
            qty: parseQty('0'),
            valueIn: inStock,
            movementType: 'VALUE_ADJUSTMENT',
            sourceId: lineId,
          },
        ])
        stockPart = addMoney(stockPart, r.applied[0]!.valueDelta)
        cogsPart = addMoney(cogsPart, r.applied[0]!.residual)
      }
      cogsPart = addMoney(cogsPart, gone)
    }
    if (addMoney(stockPart, cogsPart) !== costDelta) throw new Error('GRA invariant violated')

    outcomes.push({
      lineId,
      lineNo: stored.lineNo,
      qtyValue,
      costDelta,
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
        sourceId: lineId,
        createdBy: actor.appUserId,
      })
    }
    totalCostDelta = addMoney(totalCostDelta, costDelta)
    totalPpnDelta = addMoney(totalPpnDelta, l.ppnDelta)
  }

  for (const o of outcomes) {
    await tx
      .update(graLineTable)
      .set({
        qtyValue: o.qtyValue,
        costDelta: o.costDelta,
        stockValueDelta: o.stockValueDelta,
        cogsDelta: o.cogsDelta,
      })
      .where(and(eq(graLineTable.tenantId, actor.tenantId), eq(graLineTable.id, o.lineId)))
  }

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
  try {
    await withTenant(actor.tenantId, async (tx) => {
      throw new DryRunRollback(await postGraCore(tx, actor, id))
    })
  } catch (e) {
    if (e instanceof DryRunRollback) return e.result as GraPostResult
    throw e
  }
  throw new Error('previewGrAdjustment: unreachable')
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
      status: r.status as 'DRAFT' | 'POSTED',
      outletId: r.outletId,
      businessDate: r.businessDate,
      goodsReceiptId: r.goodsReceiptId,
      grDocNo: r.grDocNo,
      reason: r.reason as GrAdjustmentReason,
      totalCostDelta: canViewCost ? r.totalCostDelta : null,
    }))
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

    return {
      id: h.id,
      docNo: h.docNo,
      status: h.status as 'DRAFT' | 'POSTED',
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
