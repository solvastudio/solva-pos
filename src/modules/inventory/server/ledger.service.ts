import '@tanstack/react-start/server-only'
import { absQty, addQty, cmpQty, isUuid, negQty, parseQty, subMoney, toMoney, type Money, type Qty } from '~/lib/kernel'
import { runtimeIdGenerator as ledgerIdGen } from '~/lib/runtime-id'
import type { TenantTx } from '~/server/db'
import {
  applyAdjustment,
  applyFirstCost,
  applyIn,
  applyInAtReference,
  applyInUnknown,
  applyOut,
  applyOutAtValue,
  applyOutUnknown,
  applyRevaluation,
  ZERO_QTY,
  type CostBasis,
  type CostResult,
  type FirstCostResult,
  type StockBalance,
  type ValueCostResult,
} from '../domain/costing'
import {
  MOVEMENT_TYPES,
  STOCK_SOURCE_TYPES,
  type CostBackfillSourceType,
  type MovementType,
  type StockSourceType,
} from '../domain/movement-types'
import { insertCogsAdjustments, type CogsAdjustmentInsert } from './cogs-adjustment.repo'
import { insertCostBackfills, type CostBackfillInsert } from './cost-backfill.repo'
import {
  ensureBalanceRows,
  findExistingMovements,
  insertMovements,
  lockBalancesOrdered,
  setLedgerLockTimeout,
  updateBalances,
  type BalanceKey,
  type BalanceUpdate,
  type MovementInsert,
} from './ledger.repo'

/**
 * One stock change intent (SCHEMA §4.3.3). `kind`:
 * - `OUT`: outgoing `qty` (positive) → COGS (AVERAGE/MIXED/REFERENCE);
 * - `OUT_VALUE`: outgoing `qty` (positive, ≤ balance) at the value `valueIn` (≥ 0), clamped (BR-HPP-011);
 * - `IN`: incoming `qty` (positive) with `valueIn` and basis (`costBasisHint`, default DECLARED);
 * - `IN_REF`: incoming at the reference cost (return when balance ≤ 0, BR-HPP-005);
 * - `ADJUST`: signed adjustment `qty` (≠ 0);
 * - `REVALUE`: value-only change (`qty` = 0, `movementType` VALUE_ADJUSTMENT) by the signed `valueIn`, clamped (BR-HPP-009/011).
 */
export interface MovementIntent {
  readonly outletId: string
  readonly skuId: string
  readonly kind: 'OUT' | 'OUT_VALUE' | 'IN' | 'IN_REF' | 'ADJUST' | 'REVALUE'
  readonly qty: Qty
  readonly valueIn?: Money
  readonly costBasisHint?: 'DECLARED' | 'TRANSFER' | 'SNAPSHOT'
  readonly movementType: MovementType
  readonly sourceType: StockSourceType
  readonly sourceId: string
  readonly occurredAt: string
  readonly businessDate: string
  readonly reversesMovementId?: string | null
  /** The incoming goods are really free: a value of 0 counts as a known price (BR-HPP-014). */
  readonly declaredFree?: boolean
  /** The cost of these incoming goods is borrowed, not their own (BR-HPP-016). */
  readonly marksEstimate?: boolean
  /** Void/return of units sold without a cost: the value they bring back reduces COGS (BR-HPP-018). */
  readonly reversesUnknownCost?: boolean
  /** Processing order within one call (the caller assigns the numbers; see AD-22). */
  readonly order: number
}

export interface AppliedMovement {
  readonly movementId: string
  readonly sourceId: string
  readonly outletId: string
  readonly skuId: string
  readonly movementType: MovementType
  readonly valueDelta: Money
  readonly costBasis: CostBasis
  readonly isNegativeResult: boolean
  readonly balSeq: number
  /** `false` when this intent was already applied (idempotent: the existing result is returned). */
  readonly applied: boolean
  /**
   * Requested value not absorbed by the inventory value (0 for OUT and for replays).
   * OUT_VALUE/REVALUE: the caller records it in `cogs_adjustment`. IN/IN_REF/ADJUST (BR-HPP-013): applyMovements
   * records it itself unless `ctx.inboundResidualByCaller` is true.
   */
  readonly residual: Money
}

export interface ApplyContext {
  readonly tenantId: string
  readonly commandId?: string | null
  readonly actorId?: string | null
  /** Server time at processing (`processed_at`; cost reference). Injected, not read from the clock. */
  readonly processedAt: string
  /**
   * When true, the caller records the residual of IN/IN_REF/ADJUST intents itself (GR adjustment sums it per
   * document line). Otherwise applyMovements writes it to `cogs_adjustment` (BR-HPP-013).
   */
  readonly inboundResidualByCaller?: boolean
}

export interface ApplyResult {
  readonly applied: readonly AppliedMovement[]
  /** Balance keys that end up negative (the caller creates STOK_MINUS flags). */
  readonly negativeResults: readonly { outletId: string; skuId: string; qtyAfter: Qty }[]
}

function intentKey(i: MovementIntent): string {
  return `${i.sourceType}|${i.sourceId}|${i.skuId}|${i.movementType}`
}

function validateIntent(i: MovementIntent): void {
  if (!isUuid(i.outletId) || !isUuid(i.skuId) || !isUuid(i.sourceId)) {
    throw new RangeError('movement intent: outletId, skuId and sourceId must be UUIDs')
  }
  if (!(MOVEMENT_TYPES as readonly string[]).includes(i.movementType)) {
    throw new RangeError(`movement intent: unknown movementType: ${i.movementType}`)
  }
  if (!(STOCK_SOURCE_TYPES as readonly string[]).includes(i.sourceType)) {
    throw new RangeError(`movement intent: unknown sourceType: ${i.sourceType}`)
  }
  const sign = cmpQty(i.qty, parseQty('0'))
  if (i.kind === 'REVALUE') {
    if (sign !== 0) throw new RangeError('movement intent REVALUE: qty must be zero')
    if (i.movementType !== 'VALUE_ADJUSTMENT') {
      throw new RangeError('movement intent REVALUE: movementType must be VALUE_ADJUSTMENT')
    }
  } else if (i.movementType === 'VALUE_ADJUSTMENT') {
    throw new RangeError('movement intent: VALUE_ADJUSTMENT requires kind REVALUE')
  } else if (i.kind === 'ADJUST') {
    if (sign === 0) throw new RangeError('movement intent ADJUST: qty must not be zero')
  } else if (sign <= 0) {
    throw new RangeError(`movement intent ${i.kind}: qty must be positive`)
  }
  if ((i.kind === 'IN' || i.kind === 'OUT_VALUE' || i.kind === 'REVALUE') && i.valueIn === undefined) {
    throw new RangeError(`movement intent ${i.kind}: valueIn is required`)
  }
}

/** Only these use goods up, so only these leave units waiting for a price (BR-HPP-015). */
const CONSUMING_TYPES: readonly MovementType[] = ['SALE', 'RECIPE_CONSUMPTION', 'ADJUSTMENT', 'STOCK_ADJUSTMENT']

/** Incoming goods that bring their own price. A value of 0 does not, unless declared free (BR-HPP-014). */
function isPricedInbound(i: MovementIntent): boolean {
  return i.kind === 'IN' && ((i.valueIn ?? 0) > 0 || i.declaredFree === true)
}

function applyOneUnknown(balance: StockBalance, i: MovementIntent): ValueCostResult {
  if (i.kind === 'REVALUE') {
    // Nothing can be revalued while the cost is unknown.
    return {
      valueDelta: toMoney(0),
      next: balance,
      costBasis: 'UNKNOWN',
      isNegativeResult: false,
      qtyAfter: balance.qty,
      valueAfter: toMoney(0),
      noReference: true,
      residual: i.valueIn ?? toMoney(0),
    }
  }
  const isOut = i.kind === 'OUT' || i.kind === 'OUT_VALUE' || (i.kind === 'ADJUST' && cmpQty(i.qty, ZERO_QTY) < 0)
  if (isOut) {
    const r = applyOutUnknown(balance, absQty(i.qty), CONSUMING_TYPES.includes(i.movementType))
    // OUT_VALUE asked to take value out but there is none; the caller books it as COGS.
    return i.kind === 'OUT_VALUE' ? { ...r, residual: subMoney(toMoney(0), i.valueIn ?? toMoney(0)) } : r
  }
  return applyInUnknown(balance, i.qty, i.movementType === 'SALE_VOID' || i.movementType === 'RETURN_IN')
}

function applyOne(balance: StockBalance, i: MovementIntent): ValueCostResult {
  if (balance.costUnknown) return applyOneUnknown(balance, i)
  const noResidual = (r: CostResult): ValueCostResult => ({ ...r, residual: toMoney(0) })
  switch (i.kind) {
    case 'OUT':
      return noResidual(applyOut(balance, i.qty))
    case 'OUT_VALUE':
      return applyOutAtValue(balance, i.qty, i.valueIn ?? toMoney(0))
    case 'IN':
      return applyIn(balance, i.qty, i.valueIn ?? toMoney(0), i.costBasisHint ?? 'DECLARED')
    case 'IN_REF':
      return applyInAtReference(balance, i.qty)
    case 'ADJUST':
      return applyAdjustment(balance, i.qty)
    case 'REVALUE':
      return applyRevaluation(balance, i.valueIn ?? toMoney(0))
  }
}

/** Balance map key: `${outletId}|${skuId}`. */
export function balanceKeyOf(outletId: string, skuId: string): string {
  return `${outletId}|${skuId}`
}

function sortKeys(keys: readonly BalanceKey[]): BalanceKey[] {
  const unique = new Map<string, BalanceKey>()
  for (const k of keys) unique.set(balanceKeyOf(k.outletId, k.skuId), k)
  return [...unique.values()].sort((a, b) =>
    a.outletId === b.outletId ? (a.skuId < b.skuId ? -1 : a.skuId > b.skuId ? 1 : 0) : a.outletId < b.outletId ? -1 : 1,
  )
}

/**
 * Locks (creating when missing) the balance rows of the given keys `FOR UPDATE` in (outlet_id, sku_id) order (AD-22)
 * and returns them keyed by `balanceKeyOf`. Document services call this BEFORE reading the ledger (pseudo-FIFO) so the
 * balance cannot change between the read and `applyMovements` (ARCHITECTURE §5.3 lock order). Re-locking the same rows
 * later in the same transaction is a no-op.
 */
export async function lockStockBalances(
  tx: TenantTx,
  tenantId: string,
  keys: readonly BalanceKey[],
): Promise<Map<string, StockBalance>> {
  const sorted = sortKeys(keys)
  if (sorted.length === 0) return new Map()
  await setLedgerLockTimeout(tx)
  await ensureBalanceRows(tx, tenantId, sorted)
  return readBalances(tx, tenantId, sorted)
}

/** Current values of a balance this transaction already locked with `lockStockBalances`: one query. */
export async function readLockedBalance(tx: TenantTx, tenantId: string, key: BalanceKey): Promise<StockBalance> {
  return (await readBalances(tx, tenantId, [key])).get(balanceKeyOf(key.outletId, key.skuId))!
}

async function readBalances(tx: TenantTx, tenantId: string, sorted: readonly BalanceKey[]): Promise<Map<string, StockBalance>> {
  const out = new Map<string, StockBalance>()
  const locked = await lockBalancesOrdered(tx, tenantId, sorted)
  for (const row of locked) {
    out.set(balanceKeyOf(row.outletId, row.skuId), {
      qty: parseQty(row.qty),
      inventoryValue: toMoney(row.inventoryValue),
      refValue: toMoney(row.refValue),
      refQty: parseQty(row.refQty),
      rev: row.rev,
      costUnknown: row.costUnknown,
      uncostedOutQty: parseQty(row.uncostedOutQty),
      estimated: row.costEstimated,
    })
  }
  return out
}

/** The three rows written when a first price reaches goods already there or already used (BR-HPP-015). */
function backfillRecords(
  ctx: ApplyContext,
  at: { readonly outletId: string; readonly skuId: string; readonly occurredAt: string; readonly businessDate: string },
  source: { readonly backfillId: string; readonly sourceType: CostBackfillSourceType; readonly sourceId: string },
  first: FirstCostResult,
  balSeq: number,
): { movement: MovementInsert; backfill: CostBackfillInsert; cogs: CogsAdjustmentInsert } {
  const common = {
    tenantId: ctx.tenantId,
    outletId: at.outletId,
    skuId: at.skuId,
    processedAt: ctx.processedAt,
    occurredAt: at.occurredAt,
    businessDate: at.businessDate,
  }
  const createdBy = ctx.actorId ?? null
  return {
    movement: {
      ...common,
      id: ledgerIdGen.newId(),
      movementType: 'VALUE_ADJUSTMENT',
      qtyDelta: ZERO_QTY,
      valueDelta: first.stockValueDelta,
      qtyAfter: first.next.qty,
      valueAfter: first.next.inventoryValue,
      balSeq,
      costBasis: 'DECLARED',
      isNegativeResult: false,
      sourceType: 'COST_BACKFILL',
      sourceId: source.backfillId,
      reversesMovementId: null,
      commandId: ctx.commandId ?? null,
      createdBy,
    },
    backfill: {
      ...common,
      id: source.backfillId,
      sourceType: source.sourceType,
      sourceId: source.sourceId,
      priceLineId: source.sourceId,
      borrowedQtyStock: first.borrowedQtyStock,
      borrowedQtyGone: first.borrowedQtyGone,
      borrowedValue: first.borrowedValue,
      createdBy,
    },
    cogs: {
      ...common,
      id: ledgerIdGen.newId(),
      amount: first.cogs,
      sourceType: 'COST_BACKFILL',
      sourceId: source.backfillId,
      createdBy,
    },
  }
}

/**
 * Applies a list of stock intents atomically inside the caller's transaction (BR-STK-001, AD-22):
 * 1. validation; 2. lock balances `FOR UPDATE` in order (outlet_id, sku_id);
 * 3. idempotency per (source, SKU, type) — existing intents are not recalculated;
 * 4. apply in `order` using `costing`, write the ledger set-based, then one UPDATE per key.
 * Does not take the `audit_chain_head` lock (that belongs to the caller) and does not touch devices.
 */
export async function applyMovements(
  tx: TenantTx,
  ctx: ApplyContext,
  intents: readonly MovementIntent[],
): Promise<ApplyResult> {
  for (const i of intents) validateIntent(i)
  if (intents.length === 0) return { applied: [], negativeResults: [] }

  const ordered = [...intents].sort((a, b) => a.order - b.order)

  const keys = sortKeys(ordered.map((i) => ({ outletId: i.outletId, skuId: i.skuId })))
  const initial = await lockStockBalances(tx, ctx.tenantId, keys)
  const state = new Map<string, StockBalance>(initial)

  // Idempotency: intents that already exist are skipped (the previous result is returned).
  const existing = await findExistingMovements(
    tx,
    ctx.tenantId,
    ordered.map((i) => ({ sourceType: i.sourceType, sourceId: i.sourceId, skuId: i.skuId, movementType: i.movementType })),
  )

  const inserts: MovementInsert[] = []
  const applied: AppliedMovement[] = []
  const negativeResults: { outletId: string; skuId: string; qtyAfter: Qty }[] = []
  const touchedAt = new Map<string, string>()
  const seenInBatch = new Set<string>()
  const inboundCogs: CogsAdjustmentInsert[] = []
  const backfills: CostBackfillInsert[] = []

  for (const i of ordered) {
    const key = balanceKeyOf(i.outletId, i.skuId)
    const prior = existing.get(intentKey(i))
    if (prior) {
      applied.push({
        movementId: prior.id,
        sourceId: i.sourceId,
        outletId: i.outletId,
        skuId: i.skuId,
        movementType: i.movementType,
        valueDelta: toMoney(prior.valueDelta),
        costBasis: prior.costBasis as CostBasis,
        isNegativeResult: false,
        balSeq: prior.balSeq,
        applied: false,
        residual: toMoney(0),
      })
      continue
    }
    const ikey = intentKey(i)
    if (seenInBatch.has(ikey)) {
      throw new RangeError(`movement intent duplikat dalam satu panggilan: ${ikey}`)
    }
    seenInBatch.add(ikey)

    let current = state.get(key)
    if (!current) throw new Error(`balance row was not locked for ${key}`)

    // A price reaches a balance that never had one: price what is already there first (BR-HPP-015).
    if (current.costUnknown && isPricedInbound(i)) {
      const first = applyFirstCost(current, i.valueIn ?? toMoney(0), i.qty)
      current = first.next
      if (cmpQty(addQty(first.borrowedQtyStock, first.borrowedQtyGone), ZERO_QTY) > 0) {
        const backfillSeq = current.rev + 1
        const records = backfillRecords(
          ctx,
          i,
          { backfillId: ledgerIdGen.newId(), sourceType: i.sourceType as CostBackfillSourceType, sourceId: i.sourceId },
          first,
          backfillSeq,
        )
        inserts.push(records.movement)
        backfills.push(records.backfill)
        inboundCogs.push(records.cogs)
        current = { ...current, rev: backfillSeq, estimated: cmpQty(first.borrowedQtyStock, ZERO_QTY) > 0 }
      }
    }

    const result = applyOne(current, i)
    const balSeq = current.rev + 1
    let next: StockBalance = { ...result.next, rev: balSeq }
    if (i.marksEstimate && !next.costUnknown) next = { ...next, estimated: true }
    // Own-priced goods replacing an empty or short balance end the estimate (BR-HPP-016).
    else if (isPricedInbound(i) && cmpQty(current.qty, ZERO_QTY) <= 0) next = { ...next, estimated: false }
    state.set(key, next)
    touchedAt.set(key, ctx.processedAt)

    const movementId = ledgerIdGen.newId()
    inserts.push({
      id: movementId,
      tenantId: ctx.tenantId,
      outletId: i.outletId,
      skuId: i.skuId,
      processedAt: ctx.processedAt,
      occurredAt: i.occurredAt,
      businessDate: i.businessDate,
      movementType: i.movementType,
      qtyDelta: i.kind === 'OUT' || i.kind === 'OUT_VALUE' ? negQty(i.qty) : i.kind === 'REVALUE' ? parseQty('0') : i.qty,
      valueDelta: result.valueDelta,
      qtyAfter: result.next.qty,
      valueAfter: result.next.inventoryValue,
      balSeq,
      costBasis: result.costBasis,
      isNegativeResult: result.isNegativeResult,
      sourceType: i.sourceType,
      sourceId: i.sourceId,
      reversesMovementId: i.reversesMovementId ?? null,
      commandId: ctx.commandId ?? null,
      createdBy: ctx.actorId ?? null,
    })
    applied.push({
      movementId,
      sourceId: i.sourceId,
      outletId: i.outletId,
      skuId: i.skuId,
      movementType: i.movementType,
      valueDelta: result.valueDelta,
      costBasis: result.costBasis,
      isNegativeResult: result.isNegativeResult,
      balSeq,
      applied: true,
      residual: result.residual,
    })
    // A void/return of units sold without a cost brings value back, so COGS goes down by it (BR-HPP-018).
    const cogsAmount =
      i.reversesUnknownCost && !current.costUnknown ? subMoney(toMoney(0), result.valueDelta) : result.residual
    if (
      !ctx.inboundResidualByCaller &&
      (i.kind === 'IN' || i.kind === 'IN_REF' || i.kind === 'ADJUST') &&
      cogsAmount !== 0
    ) {
      inboundCogs.push({
        id: ledgerIdGen.newId(),
        tenantId: ctx.tenantId,
        outletId: i.outletId,
        skuId: i.skuId,
        processedAt: ctx.processedAt,
        occurredAt: i.occurredAt,
        businessDate: i.businessDate,
        amount: cogsAmount,
        sourceType: i.sourceType,
        sourceId: i.sourceId,
        createdBy: ctx.actorId ?? null,
      })
    }
    if (result.isNegativeResult) {
      negativeResults.push({ outletId: i.outletId, skuId: i.skuId, qtyAfter: result.next.qty })
    }
  }

  await insertMovements(tx, inserts)
  await insertCostBackfills(tx, backfills)
  await insertCogsAdjustments(tx, inboundCogs)

  const balanceUpdates: BalanceUpdate[] = []
  for (const k of keys) {
    const key = balanceKeyOf(k.outletId, k.skuId)
    const s = state.get(key)
    if (!s) continue
    if (initial.get(key)?.rev === s.rev) continue // no new movement for this key
    balanceUpdates.push({
      key: k,
      next: {
        qty: s.qty,
        inventoryValue: s.inventoryValue,
        refValue: s.refValue,
        refQty: s.refQty,
        rev: s.rev,
        costUnknown: s.costUnknown,
        uncostedOutQty: s.uncostedOutQty,
        costEstimated: s.estimated,
        lastMovementAt: touchedAt.get(key) ?? ctx.processedAt,
        updatedAt: ctx.processedAt,
      },
    })
  }
  await updateBalances(tx, ctx.tenantId, balanceUpdates)

  return { applied, negativeResults }
}

export interface PriceFill {
  readonly outletId: string
  readonly skuId: string
  /** Price of `priceQty` base units; 0 means really free. */
  readonly priceValue: Money
  readonly priceQty: Qty
  readonly occurredAt: string
  readonly businessDate: string
}

export interface AppliedPriceFill {
  readonly fill: PriceFill
  readonly backfillId: string
  readonly cogs: Money
  readonly stockValue: Money
}

/**
 * Manual cost entry for balances without a cost (BR-HPP-019). Balances whose cost is already known are left out
 * of the result. Each (outlet, SKU) may appear only once.
 */
export async function applyPriceFills(
  tx: TenantTx,
  ctx: ApplyContext,
  fills: readonly PriceFill[],
): Promise<AppliedPriceFill[]> {
  const balances = await lockStockBalances(tx, ctx.tenantId, fills)
  const rows: ReturnType<typeof backfillRecords>[] = []
  const updates: BalanceUpdate[] = []
  const applied: AppliedPriceFill[] = []

  for (const fill of fills) {
    const current = balances.get(balanceKeyOf(fill.outletId, fill.skuId))!
    if (!current.costUnknown) continue
    const first = applyFirstCost(current, fill.priceValue, fill.priceQty)
    const backfillId = ledgerIdGen.newId()
    const balSeq = current.rev + 1
    rows.push(backfillRecords(ctx, fill, { backfillId, sourceType: 'COST_FILL', sourceId: backfillId }, first, balSeq))
    updates.push({
      key: { outletId: fill.outletId, skuId: fill.skuId },
      next: {
        qty: first.next.qty,
        inventoryValue: first.next.inventoryValue,
        refValue: first.next.refValue,
        refQty: first.next.refQty,
        rev: balSeq,
        costUnknown: false,
        uncostedOutQty: first.next.uncostedOutQty,
        costEstimated: false,
        lastMovementAt: ctx.processedAt,
        updatedAt: ctx.processedAt,
      },
    })
    applied.push({ fill, backfillId, cogs: first.cogs, stockValue: first.stockValueDelta })
  }

  await insertMovements(tx, rows.map((r) => r.movement))
  await insertCostBackfills(tx, rows.map((r) => r.backfill))
  await insertCogsAdjustments(tx, rows.map((r) => r.cogs))
  await updateBalances(tx, ctx.tenantId, updates)
  return applied
}
