import {
  absQty,
  addMoney,
  addQty,
  cmpQty,
  D,
  isPositiveQty,
  maxMoney,
  negMoney,
  negQty,
  parseQty,
  proRate,
  QtyError,
  qtyToDecimal,
  subMoney,
  subQty,
  toMoney,
  type Money,
  type Qty,
} from '~/lib/kernel'

/**
 * Moving-average costing engine (BR-HPP-001..005, BR-STK-030/032). Pure: no I/O, no clock.
 * The balance is stored as quantity + inventory value; the average cost is NOT stored (recomputed).
 * `rev` is not changed here — incrementing it belongs to the ledger applier (BR-STK-006).
 */

export type CostBasis = 'AVERAGE' | 'REFERENCE' | 'MIXED' | 'SNAPSHOT' | 'TRANSFER' | 'DECLARED' | 'UNKNOWN'

export interface StockBalance {
  readonly qty: Qty
  readonly inventoryValue: Money
  /** Reference cost numerator: the value at the last time qty was > 0 (BR-HPP-005). */
  readonly refValue: Money
  /** Reference cost denominator: the qty at that same time. */
  readonly refQty: Qty
  readonly rev: number
  /** True until a price has ever been recorded (BR-HPP-014). While true, `inventoryValue` is 0. */
  readonly costUnknown: boolean
  /** Units used up while the cost was unknown; they get a COGS adjustment once a price arrives. */
  readonly uncostedOutQty: Qty
  /** The current cost is borrowed from another source (BR-HPP-016). */
  readonly estimated: boolean
}

export interface CostResult {
  /** Sign: outgoing → ≤ 0; incoming → ≥ 0 (except closing a negative balance). */
  readonly valueDelta: Money
  readonly next: StockBalance
  readonly costBasis: CostBasis
  readonly isNegativeResult: boolean
  readonly qtyAfter: Qty
  readonly valueAfter: Money
  /** True when the outgoing movement uses an empty reference (no positive balance has ever existed); COGS = 0. */
  readonly noReference: boolean
}

/** A cost result whose requested value may not be fully absorbed by the inventory value (BR-HPP-011). */
export interface ValueCostResult extends CostResult {
  /**
   * Part of the requested value change that was NOT applied to the inventory value (requested − applied).
   * Recorded in `cogs_adjustment` when non-zero. Positive = COGS up, negative = COGS down.
   */
  readonly residual: Money
}

export const ZERO_QTY: Qty = parseQty('0')

export function emptyBalance(): StockBalance {
  return {
    qty: ZERO_QTY,
    inventoryValue: toMoney(0),
    refValue: toMoney(0),
    refQty: ZERO_QTY,
    rev: 0,
    costUnknown: true,
    uncostedOutQty: ZERO_QTY,
    estimated: false,
  }
}

function requirePositive(q: Qty, label: string): void {
  if (!isPositiveQty(q)) {
    throw new QtyError('NOT_POSITIVE', `${label} must be greater than 0: "${q}"`)
  }
}

/** After every movement: the reference is updated only when the new balance is > 0 (BR-HPP-005). */
function withReference(
  next: Pick<StockBalance, 'qty' | 'inventoryValue' | 'rev'>,
  prev: StockBalance,
): StockBalance {
  const merged: StockBalance = { ...prev, ...next }
  if (cmpQty(next.qty, ZERO_QTY) > 0) {
    return { ...merged, refValue: next.inventoryValue, refQty: next.qty }
  }
  return merged
}

function assertInvariant(next: StockBalance): void {
  if (cmpQty(next.qty, ZERO_QTY) === 0 && next.inventoryValue !== 0) {
    throw new Error(`costing invariant violated: qty 0 with value ${next.inventoryValue}`)
  }
  if (next.costUnknown && next.inventoryValue !== 0) {
    throw new Error(`costing invariant violated: costUnknown with value ${next.inventoryValue}`)
  }
}

/**
 * Outgoing `qtyOut` (> 0) under rules BR-HPP-003/005:
 * - balance > 0 and sufficient ⇒ AVERAGE (fully used ⇒ the whole value);
 * - balance > 0 but insufficient ⇒ MIXED (the shortfall is costed at the reference cost);
 * - balance ≤ 0 ⇒ REFERENCE.
 */
export function applyOut(b: StockBalance, qtyOut: Qty): CostResult {
  requirePositive(qtyOut, 'qtyOut')

  let hpp: Money
  let basis: CostBasis
  let noReference = false

  if (cmpQty(b.qty, ZERO_QTY) > 0 && cmpQty(qtyOut, b.qty) <= 0) {
    hpp = cmpQty(qtyOut, b.qty) === 0 ? b.inventoryValue : proRate(b.inventoryValue, qtyOut, b.qty)
    basis = 'AVERAGE'
  } else if (cmpQty(b.qty, ZERO_QTY) > 0) {
    // MIXED: the whole positive balance is consumed; the shortfall uses the reference cost.
    const short = subQty(qtyOut, b.qty)
    let hpp2: Money = toMoney(0)
    if (cmpQty(b.refQty, ZERO_QTY) > 0) {
      hpp2 = proRate(b.refValue, short, b.refQty)
    } else {
      noReference = true
    }
    hpp = addMoney(b.inventoryValue, hpp2)
    basis = 'MIXED'
  } else {
    // REFERENCE: zero or negative balance; the whole outgoing quantity uses the reference cost.
    hpp = cmpQty(b.refQty, ZERO_QTY) > 0 ? proRate(b.refValue, qtyOut, b.refQty) : toMoney(0)
    if (cmpQty(b.refQty, ZERO_QTY) === 0) noReference = true
    basis = 'REFERENCE'
  }

  const qtyAfter = subQty(b.qty, qtyOut)
  const valueAfter = cmpQty(qtyAfter, ZERO_QTY) === 0 ? toMoney(0) : subMoney(b.inventoryValue, hpp)
  const next = withReference(
    { qty: qtyAfter, inventoryValue: valueAfter, rev: b.rev },
    b,
  )
  assertInvariant(next)

  return {
    valueDelta: negMoney(hpp),
    next,
    costBasis: basis,
    isNegativeResult: cmpQty(qtyAfter, ZERO_QTY) < 0,
    qtyAfter,
    valueAfter,
    noReference,
  }
}

/**
 * Addition with an explicit value (applyIn, applyInAtReference, positive adjustments; BR-HPP-005/013, BR-STK-032).
 * The value after must not contradict the quantity sign:
 * - qty after = 0 ⇒ value 0;
 * - qty after > 0 but value would be < 0 ⇒ the units left take this movement's unit cost: R(valueIn × qtyAfter / qtyIn);
 * - qty after < 0 but value would be > 0 ⇒ value 0.
 * residual = valueIn − valueDelta: the COGS correction of units sold earlier at the reference cost.
 */
function addWithValue(b: StockBalance, qtyIn: Qty, valueIn: Money, basis: CostBasis): ValueCostResult {
  const qtyAfter = addQty(b.qty, qtyIn)
  const sign = cmpQty(qtyAfter, ZERO_QTY)
  let valueAfter: Money = addMoney(b.inventoryValue, valueIn)
  if (sign === 0 || (sign < 0 && valueAfter > 0)) {
    valueAfter = toMoney(0)
  } else if (sign > 0 && valueAfter < 0) {
    valueAfter = proRate(valueIn, qtyAfter, qtyIn)
  }
  const valueDelta = subMoney(valueAfter, b.inventoryValue)
  const updated = withReference({ qty: qtyAfter, inventoryValue: valueAfter, rev: b.rev }, b)
  const next: StockBalance = valueIn > 0 ? { ...updated, costUnknown: false } : updated
  assertInvariant(next)
  return {
    valueDelta,
    next,
    costBasis: basis,
    isNegativeResult: sign < 0,
    qtyAfter,
    valueAfter,
    noReference: false,
    residual: subMoney(valueIn, valueDelta),
  }
}

/**
 * Priced goods arriving on a negative balance always correct COGS to the actual price (BR-HPP-013):
 * units left over take the incoming price; units still short keep their old value.
 */
function coverNegative(b: StockBalance, qtyIn: Qty, valueIn: Money, basis: CostBasis): ValueCostResult {
  const qtyAfter = addQty(b.qty, qtyIn)
  const sign = cmpQty(qtyAfter, ZERO_QTY)
  let valueAfter: Money = toMoney(0)
  if (sign > 0) valueAfter = proRate(valueIn, qtyAfter, qtyIn)
  else if (sign < 0) valueAfter = proRate(b.inventoryValue, absQty(qtyAfter), absQty(b.qty))
  const valueDelta = subMoney(valueAfter, b.inventoryValue)
  const updated = withReference({ qty: qtyAfter, inventoryValue: valueAfter, rev: b.rev }, b)
  // Units still short will be sold at the newest known price.
  const next: StockBalance =
    sign > 0 ? { ...updated, costUnknown: false } : { ...updated, refValue: valueIn, refQty: qtyIn, costUnknown: false }
  assertInvariant(next)
  return {
    valueDelta,
    next,
    costBasis: basis,
    isNegativeResult: sign < 0,
    qtyAfter,
    valueAfter,
    noReference: false,
    residual: subMoney(valueIn, valueDelta),
  }
}

/** Incoming with a value supplied by the caller (GR, transfer, return). Also applies when the balance is negative. */
export function applyIn(
  b: StockBalance,
  qtyIn: Qty,
  valueIn: Money,
  basis: 'DECLARED' | 'TRANSFER' | 'SNAPSHOT',
): ValueCostResult {
  requirePositive(qtyIn, 'qtyIn')
  if (valueIn > 0 && cmpQty(b.qty, ZERO_QTY) < 0) return coverNegative(b, qtyIn, valueIn, basis)
  return addWithValue(b, qtyIn, valueIn, basis)
}

/** Largest value decrease allowed without making the inventory value negative: −max(0, value). */
function valueFloor(b: StockBalance): Money {
  return negMoney(maxMoney(b.inventoryValue, toMoney(0)))
}

/**
 * Revaluation without quantity change (`VALUE_ADJUSTMENT`, BR-HPP-009/011).
 * - balance qty ≤ 0: nothing is applied; the whole `value` is residual;
 * - `value` ≥ 0: fully applied;
 * - `value` < 0: applied down to inventory value 0 at most; the rest is residual.
 */
export function applyRevaluation(b: StockBalance, value: Money): ValueCostResult {
  let applied: Money = toMoney(0)
  if (cmpQty(b.qty, ZERO_QTY) > 0) {
    applied = value >= 0 ? value : maxMoney(value, valueFloor(b))
  }
  const valueAfter = addMoney(b.inventoryValue, applied)
  const next = withReference({ qty: b.qty, inventoryValue: valueAfter, rev: b.rev }, b)
  assertInvariant(next)
  return {
    valueDelta: applied,
    next,
    costBasis: 'DECLARED',
    isNegativeResult: false,
    qtyAfter: b.qty,
    valueAfter,
    noReference: false,
    residual: subMoney(value, applied),
  }
}

/**
 * Outgoing `qtyOut` at a predetermined value `valueOut` ≥ 0 (purchase return, GR quantity decrease; BR-HPP-011/012).
 * Precondition: 0 < qtyOut ≤ balance qty (the caller rejects insufficient stock with a business error first).
 * - balance becomes 0: the value is forced to 0 (applied = −old value);
 * - otherwise: applied = max(−valueOut, −max(0, old value)).
 * residual = (−valueOut) − applied.
 */
export function applyOutAtValue(b: StockBalance, qtyOut: Qty, valueOut: Money): ValueCostResult {
  requirePositive(qtyOut, 'qtyOut')
  if (valueOut < 0) {
    throw new QtyError('NOT_POSITIVE', 'valueOut must not be negative')
  }
  if (cmpQty(qtyOut, b.qty) > 0) {
    throw new RangeError(`applyOutAtValue: qtyOut ${qtyOut} exceeds balance qty ${b.qty}`)
  }
  const qtyAfter = subQty(b.qty, qtyOut)
  const applied: Money =
    cmpQty(qtyAfter, ZERO_QTY) === 0 ? negMoney(b.inventoryValue) : maxMoney(negMoney(valueOut), valueFloor(b))
  const valueAfter = cmpQty(qtyAfter, ZERO_QTY) === 0 ? toMoney(0) : addMoney(b.inventoryValue, applied)
  const next = withReference({ qty: qtyAfter, inventoryValue: valueAfter, rev: b.rev }, b)
  assertInvariant(next)
  return {
    valueDelta: applied,
    next,
    costBasis: 'DECLARED',
    isNegativeResult: false,
    qtyAfter,
    valueAfter,
    noReference: false,
    residual: subMoney(negMoney(valueOut), applied),
  }
}

/**
 * Incoming on a balance ≤ 0 valued at the reference cost (BR-HPP-005): `R(refValue × qtyIn / refQty)`,
 * zero when the reference is empty.
 */
export function applyInAtReference(b: StockBalance, qtyIn: Qty): ValueCostResult {
  requirePositive(qtyIn, 'qtyIn')
  const valueIn = cmpQty(b.refQty, ZERO_QTY) > 0 ? proRate(b.refValue, qtyIn, b.refQty) : toMoney(0)
  return addWithValue(b, qtyIn, valueIn, 'REFERENCE')
}

/**
 * Adjustment (stocktake, BR-STK-030/032). `delta < 0` ⇒ outgoing `|delta|` (AVERAGE/MIXED/REFERENCE).
 * `delta > 0` ⇒ value `R(value × delta / qty)` when the balance > 0, or `delta × reference cost` when ≤ 0.
 */
export function applyAdjustment(b: StockBalance, delta: Qty): ValueCostResult {
  if (qtyToDecimal(delta).isZero()) {
    throw new QtyError('NOT_POSITIVE', 'adjustment delta must not be zero')
  }
  if (qtyToDecimal(delta).isNegative()) {
    return { ...applyOut(b, parseQty(qtyToDecimal(delta).negated().toFixed())), residual: toMoney(0) }
  }
  if (cmpQty(b.qty, ZERO_QTY) > 0) {
    const valueIn = proRate(b.inventoryValue, delta, b.qty)
    return addWithValue(b, delta, valueIn, 'DECLARED')
  }
  const valueIn = cmpQty(b.refQty, ZERO_QTY) > 0 ? proRate(b.refValue, delta, b.refQty) : toMoney(0)
  return addWithValue(b, delta, valueIn, 'REFERENCE')
}

/** Last reference cost (ref_value / ref_qty) used for calculation; not stored as a fraction. */
export function referenceUnit(b: StockBalance): { value: Money; qty: Qty } {
  return { value: b.refValue, qty: b.refQty }
}

/** Average cost for DISPLAY only: value ÷ qty to 2 decimals (half-up). `null` when balance ≤ 0 or the cost is unknown. */
export function averageCostForDisplay(b: StockBalance): string | null {
  if (b.costUnknown || cmpQty(b.qty, ZERO_QTY) <= 0) return null
  return new D(b.inventoryValue).div(qtyToDecimal(b.qty)).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2)
}

function positivePart(q: Qty): Qty {
  return cmpQty(q, ZERO_QTY) > 0 ? q : ZERO_QTY
}

function unknownResult(next: StockBalance): ValueCostResult {
  assertInvariant(next)
  return {
    valueDelta: toMoney(0),
    next,
    costBasis: 'UNKNOWN',
    isNegativeResult: cmpQty(next.qty, ZERO_QTY) < 0,
    qtyAfter: next.qty,
    valueAfter: toMoney(0),
    noReference: true,
    residual: toMoney(0),
  }
}

/**
 * Outgoing from a balance whose cost is unknown: no value moves (BR-HPP-014).
 * `consumed` = the goods are used up (sale, recipe, loss) and must be costed later; false for goods that
 * only move away (transfer, purchase return).
 */
export function applyOutUnknown(b: StockBalance, qtyOut: Qty, consumed: boolean): ValueCostResult {
  requirePositive(qtyOut, 'qtyOut')
  const onHand = positivePart(b.qty)
  const fromStock = cmpQty(qtyOut, onHand) < 0 ? qtyOut : onHand
  return unknownResult({
    ...b,
    qty: subQty(b.qty, qtyOut),
    uncostedOutQty: consumed ? addQty(b.uncostedOutQty, fromStock) : b.uncostedOutQty,
  })
}

/**
 * Incoming goods without a price onto a balance whose cost is unknown (BR-HPP-014).
 * `reversal` = a void or customer return: it undoes an earlier use instead of adding new goods.
 */
export function applyInUnknown(b: StockBalance, qtyIn: Qty, reversal: boolean): ValueCostResult {
  requirePositive(qtyIn, 'qtyIn')
  const qtyAfter = addQty(b.qty, qtyIn)
  const shortAfter = positivePart(negQty(qtyAfter))
  const usedBefore = addQty(b.uncostedOutQty, positivePart(negQty(b.qty)))
  const uncostedOutQty = reversal
    ? positivePart(subQty(subQty(usedBefore, qtyIn), shortAfter))
    : subQty(usedBefore, shortAfter)
  return unknownResult({ ...b, qty: qtyAfter, uncostedOutQty })
}

export interface FirstCostResult {
  readonly next: StockBalance
  /** New value of the goods on hand (negative when the balance is short). */
  readonly stockValueDelta: Money
  /** Cost of the units already used; recorded as a COGS adjustment. */
  readonly cogs: Money
  readonly borrowedQtyStock: Qty
  readonly borrowedQtyGone: Qty
  readonly borrowedValue: Money
}

/**
 * First time a price is known for a balance (BR-HPP-015): goods on hand take that price and units already used
 * get a COGS adjustment. The price per base unit is `priceValue / priceQty`.
 */
export function applyFirstCost(b: StockBalance, priceValue: Money, priceQty: Qty): FirstCostResult {
  requirePositive(priceQty, 'priceQty')
  if (!b.costUnknown) throw new Error('applyFirstCost: the cost is already known')
  const onHand = positivePart(b.qty)
  const short = positivePart(negQty(b.qty))
  const gone = addQty(b.uncostedOutQty, short)
  const shortValue = proRate(priceValue, short, priceQty)
  const inventoryValue =
    cmpQty(short, ZERO_QTY) > 0 ? subMoney(toMoney(0), shortValue) : proRate(priceValue, onHand, priceQty)
  const next: StockBalance = {
    ...b,
    inventoryValue,
    refValue: priceValue,
    refQty: priceQty,
    costUnknown: false,
    uncostedOutQty: ZERO_QTY,
    estimated: false,
  }
  assertInvariant(next)
  return {
    next,
    stockValueDelta: inventoryValue,
    cogs: addMoney(proRate(priceValue, b.uncostedOutQty, priceQty), shortValue),
    borrowedQtyStock: onHand,
    borrowedQtyGone: gone,
    borrowedValue: proRate(priceValue, addQty(onHand, gone), priceQty),
  }
}
