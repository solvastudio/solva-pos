import { allocateLR, D, percentOf, ratioRound, toMoney, type Money } from '~/lib/kernel'

/**
 * Goods receipt value chain (BR-STK-034..036, SCHEMA §4.3.5): gross → line discount → document discount
 * → additional charges → VAT. Pure and deterministic; used by the server at posting and by the form preview.
 */

export type GrDiscountType = 'PERCENT' | 'NOMINAL'
export type GrAllocModeInput = 'AUTO' | 'MANUAL'

/** i18n keys thrown by `computeGrCosts` (DESIGN §6.5). */
export type GrCostErrorKey =
  | 'admin.stock.err.discountExceedsValue'
  | 'admin.stock.err.manualAllocRequired'
  | 'admin.stock.err.allocMismatch'
  | 'admin.stock.err.allocExceedsLine'
  | 'admin.stock.err.ppnNeedsTaxableLine'
  | 'admin.stock.err.ppnExceedsTaxable'

export class GrCostError extends Error {
  constructor(
    readonly key: GrCostErrorKey,
    readonly lineNo?: number,
  ) {
    super(key)
    this.name = 'GrCostError'
  }
}

export interface GrCostLineInput {
  readonly lineNo: number
  /** Gross line value (typed, or `mulRound(unitCost, qty)` computed by the caller). */
  readonly lineValue: Money
  readonly discountType: GrDiscountType | null
  /** Scale-4 percent string, e.g. "10.0000"; required when `discountType = 'PERCENT'`. */
  readonly discountPct: string | null
  /** Required when `discountType = 'NOMINAL'`. */
  readonly discountInput: Money | null
  readonly taxable: boolean
  /** MANUAL mode only. */
  readonly manualDocDiscountAlloc: Money | null
  /** MANUAL mode only. */
  readonly manualChargeAlloc: Money | null
}

export interface GrCostInput {
  readonly isPkp: boolean
  readonly allocMode: GrAllocModeInput
  readonly docDiscountType: GrDiscountType | null
  readonly docDiscountPct: string | null
  readonly docDiscountInput: Money | null
  readonly chargeAmounts: readonly Money[]
  readonly ppnAmount: Money
  /** Typed values include PPN (BR-STK-050); results are converted to before-PPN values. Default false. */
  readonly pricesIncludePpn?: boolean
  readonly lines: readonly GrCostLineInput[]
}

export interface GrCostLineResult {
  readonly lineNo: number
  /** Gross line value before PPN (equals the input value unless converted, BR-STK-050). */
  readonly lineValue: Money
  readonly lineDiscount: Money
  readonly lineNet: Money
  readonly docDiscountAlloc: Money
  readonly chargeAlloc: Money
  readonly ppnAlloc: Money
  readonly costValue: Money
}

export interface GrCostResult {
  readonly lines: readonly GrCostLineResult[]
  readonly grossTotal: Money
  readonly lineDiscountTotal: Money
  readonly subtotal: Money
  readonly docDiscountAmount: Money
  readonly chargesTotal: Money
  readonly ppnAmount: Money
  readonly invoiceTotal: Money
  readonly totalValue: Money
}

function assertSafeNonNegInt(n: number, label: string): void {
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) {
    throw new RangeError(`${label} must be a safe non-negative integer: ${String(n)}`)
  }
}

function assertDiscountPair(type: GrDiscountType | null, pct: string | null, input: Money | null, label: string): void {
  if (type === 'PERCENT') {
    if (typeof pct !== 'string') throw new RangeError(`${label} PERCENT requires discountPct string`)
  } else if (type === 'NOMINAL') {
    if (input === null) throw new RangeError(`${label} NOMINAL requires discountInput`)
    assertSafeNonNegInt(input, `${label}.discountInput`)
  }
}

/** LR allocation by weight; zero total ⇒ all zero; positive total with zero weights ⇒ `null`. */
function allocate(total: Money, weights: readonly number[], ranks: readonly number[]): Money[] | null {
  if (total === 0) return weights.map(() => toMoney(0))
  if (weights.reduce((a, w) => a + w, 0) === 0) return null
  return allocateLR(total, weights, ranks)
}

export function computeGrCosts(input: GrCostInput): GrCostResult {
  if (input.lines.length === 0) {
    throw new RangeError('computeGrCosts requires at least one line')
  }
  assertSafeNonNegInt(input.ppnAmount, 'ppnAmount')
  input.chargeAmounts.forEach((c, idx) => assertSafeNonNegInt(c, `chargeAmounts[${idx}]`))
  assertDiscountPair(input.docDiscountType, input.docDiscountPct, input.docDiscountInput, 'docDiscount')
  for (const l of input.lines) {
    assertSafeNonNegInt(l.lineValue, `line[${l.lineNo}].lineValue`)
    assertDiscountPair(l.discountType, l.discountPct, l.discountInput, `line[${l.lineNo}]`)
  }

  const sorted = [...input.lines].sort((a, b) => a.lineNo - b.lineNo)
  const ranks = sorted.map((l) => l.lineNo)

  const lineDiscounts: Money[] = []
  const lineNets: Money[] = []
  for (const l of sorted) {
    let disc: Money
    if (l.discountType === 'PERCENT') {
      disc = percentOf(l.lineValue, l.discountPct!)
    } else if (l.discountType === 'NOMINAL') {
      disc = toMoney(l.discountInput!)
    } else {
      disc = toMoney(0)
    }
    if (disc > l.lineValue) {
      throw new GrCostError('admin.stock.err.discountExceedsValue', l.lineNo)
    }
    lineDiscounts.push(disc)
    lineNets.push(toMoney(l.lineValue - disc))
  }

  const subtotal = toMoney(lineNets.reduce((a, v) => a + v, 0))
  let docDiscountAmount: Money
  if (input.docDiscountType === 'PERCENT') {
    docDiscountAmount = percentOf(subtotal, input.docDiscountPct!)
  } else if (input.docDiscountType === 'NOMINAL') {
    docDiscountAmount = toMoney(input.docDiscountInput!)
  } else {
    docDiscountAmount = toMoney(0)
  }
  if (docDiscountAmount > subtotal) {
    throw new GrCostError('admin.stock.err.discountExceedsValue')
  }

  const chargesTotal = toMoney(input.chargeAmounts.reduce((a, v) => a + v, 0))

  let docAlloc: Money[]
  let chargeAlloc: Money[]
  if (input.allocMode === 'AUTO') {
    const da = allocate(docDiscountAmount, lineNets, ranks)
    if (!da) throw new GrCostError('admin.stock.err.manualAllocRequired')
    docAlloc = da
    const afterDoc = lineNets.map((n, i) => toMoney(n - docAlloc[i]!))
    const ca = allocate(chargesTotal, afterDoc, ranks)
    if (!ca) throw new GrCostError('admin.stock.err.manualAllocRequired')
    chargeAlloc = ca
  } else {
    docAlloc = sorted.map((l, i) => {
      const a = toMoney(l.manualDocDiscountAlloc ?? 0)
      if (a < 0 || a > lineNets[i]!) {
        throw new GrCostError('admin.stock.err.allocExceedsLine', l.lineNo)
      }
      return a
    })
    if (docAlloc.reduce((a, b) => a + b, 0) !== docDiscountAmount) {
      throw new GrCostError('admin.stock.err.allocMismatch')
    }
    chargeAlloc = sorted.map((l) => {
      const a = toMoney(l.manualChargeAlloc ?? 0)
      if (a < 0) throw new GrCostError('admin.stock.err.allocMismatch')
      return a
    })
    if (chargeAlloc.reduce((a, b) => a + b, 0) !== chargesTotal) {
      throw new GrCostError('admin.stock.err.allocMismatch')
    }
  }

  const afterDoc = lineNets.map((n, i) => toMoney(n - docAlloc[i]!))
  const ppnWeights = sorted.map((l, i) => (l.taxable ? afterDoc[i]! : 0))
  const ppnAlloc = allocate(toMoney(input.ppnAmount), ppnWeights, ranks)
  if (!ppnAlloc) throw new GrCostError('admin.stock.err.ppnNeedsTaxableLine')

  const includePpn = input.pricesIncludePpn === true
  const converted = sorted.map((l, i) => {
    const p = ppnAlloc[i]!
    const n = afterDoc[i]!
    if (!includePpn || p === 0) {
      return { lineValue: toMoney(l.lineValue), lineDiscount: lineDiscounts[i]!, docAlloc: docAlloc[i]!, base: n }
    }
    if (p > n) throw new GrCostError('admin.stock.err.ppnExceedsTaxable', l.lineNo)
    const base = toMoney(n - p)
    const lineDiscount = ratioRound(lineDiscounts[i]!, String(base), String(n))
    const alloc = ratioRound(docAlloc[i]!, String(base), String(n))
    return { lineValue: toMoney(base + lineDiscount + alloc), lineDiscount, docAlloc: alloc, base }
  })

  const lines: GrCostLineResult[] = sorted.map((l, i) => {
    const c = converted[i]!
    return {
      lineNo: l.lineNo,
      lineValue: c.lineValue,
      lineDiscount: c.lineDiscount,
      lineNet: toMoney(c.lineValue - c.lineDiscount),
      docDiscountAlloc: c.docAlloc,
      chargeAlloc: chargeAlloc[i]!,
      ppnAlloc: ppnAlloc[i]!,
      costValue: toMoney(c.base + chargeAlloc[i]! + (input.isPkp ? 0 : ppnAlloc[i]!)),
    }
  })

  const grossTotal = toMoney(lines.reduce((a, l) => a + l.lineValue, 0))
  const lineDiscountTotal = toMoney(lines.reduce((a, l) => a + l.lineDiscount, 0))
  const netSubtotal = toMoney(lines.reduce((a, l) => a + l.lineNet, 0))
  const docDiscountTotal = toMoney(lines.reduce((a, l) => a + l.docDiscountAlloc, 0))
  const invoiceTotal = toMoney(netSubtotal - docDiscountTotal + chargesTotal + input.ppnAmount)
  const totalValue = toMoney(lines.reduce((a, l) => a + l.costValue, 0))

  return {
    lines,
    grossTotal,
    lineDiscountTotal,
    subtotal: netSubtotal,
    docDiscountAmount: docDiscountTotal,
    chargesTotal,
    ppnAmount: toMoney(input.ppnAmount),
    invoiceTotal,
    totalValue,
  }
}

/**
 * Suggested PPN from a tax rate (BR-STK-049): base = Σ (line net − document discount allocation) of taxable
 * lines, computed from the typed values; rounded once on the total. Throws `GrCostError` like `computeGrCosts`.
 */
export function suggestGrPpn(input: GrCostInput, rate: string): Money {
  const typed = computeGrCosts({ ...input, ppnAmount: toMoney(0), pricesIncludePpn: false })
  const taxableByLine = new Map(input.lines.map((l) => [l.lineNo, l.taxable]))
  const base = toMoney(
    typed.lines.reduce((a, l) => (taxableByLine.get(l.lineNo) ? a + l.lineNet - l.docDiscountAlloc : a), 0),
  )
  if (input.pricesIncludePpn === true) {
    return ratioRound(base, rate, new D(rate).plus(100).toFixed())
  }
  return percentOf(base, rate)
}
