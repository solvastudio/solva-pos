import '@tanstack/react-start/server-only'
import { cmpQty, isUuid, parseQty, toMoney, type Money, type Qty } from '~/lib/kernel'
import { runtimeIdGenerator as ledgerIdGen } from '~/lib/runtime-id'
import type { TenantTx } from '~/server/db'
import {
  applyAdjustment,
  applyIn,
  applyInAtReference,
  applyOut,
  applyOutAtValue,
  applyRevaluation,
  type CostBasis,
  type CostResult,
  type StockBalance,
  type ValueCostResult,
} from '../domain/costing'
import { MOVEMENT_TYPES, STOCK_SOURCE_TYPES, type MovementType, type StockSourceType } from '../domain/movement-types'
import { insertCogsAdjustments, type CogsAdjustmentInsert } from './cogs-adjustment.repo'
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

function applyOne(balance: StockBalance, i: MovementIntent): ValueCostResult {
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
  const out = new Map<string, StockBalance>()
  if (sorted.length === 0) return out
  await setLedgerLockTimeout(tx)
  await ensureBalanceRows(tx, tenantId, sorted)
  const locked = await lockBalancesOrdered(tx, tenantId, sorted)
  for (const row of locked) {
    out.set(balanceKeyOf(row.outletId, row.skuId), {
      qty: parseQty(row.qty),
      inventoryValue: toMoney(row.inventoryValue),
      refValue: toMoney(row.refValue),
      refQty: parseQty(row.refQty),
      rev: row.rev,
    })
  }
  return out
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

    const current = state.get(key)
    if (!current) throw new Error(`balance row was not locked for ${key}`)
    const result = applyOne(current, i)
    const balSeq = current.rev + 1
    const next: StockBalance = { ...result.next, rev: balSeq }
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
      qtyDelta: i.kind === 'OUT' || i.kind === 'OUT_VALUE' ? negate(i.qty) : i.kind === 'REVALUE' ? parseQty('0') : i.qty,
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
    if (
      !ctx.inboundResidualByCaller &&
      (i.kind === 'IN' || i.kind === 'IN_REF' || i.kind === 'ADJUST') &&
      result.residual !== 0
    ) {
      inboundCogs.push({
        id: ledgerIdGen.newId(),
        tenantId: ctx.tenantId,
        outletId: i.outletId,
        skuId: i.skuId,
        processedAt: ctx.processedAt,
        occurredAt: i.occurredAt,
        businessDate: i.businessDate,
        amount: result.residual,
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
        lastMovementAt: touchedAt.get(key) ?? ctx.processedAt,
        updatedAt: ctx.processedAt,
      },
    })
  }
  await updateBalances(tx, ctx.tenantId, balanceUpdates)

  return { applied, negativeResults }
}

function negate(q: Qty): Qty {
  return parseQty(q.startsWith('-') ? q.slice(1) : `-${q}`)
}
