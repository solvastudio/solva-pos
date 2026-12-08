import { cmpQty, mulRound, parseQty, toMoney, type Qty } from '~/lib/kernel'
import {
  computeGrCosts,
  GrCostError,
  type GrCostLineInput,
  type GrCostResult,
} from '~/modules/inventory/shared'

export type DiscountKind = 'NONE' | 'PERCENT' | 'NOMINAL'

export interface GrFormLine {
  key: string
  skuId: string
  uomId: string
  uomCode: string
  qty: string
  qtyBonus: string
  priceMode: 'UNIT' | 'TOTAL'
  unitCost: number | null
  lineValue: number | null
  discountKind: DiscountKind
  discountPct: string
  discountInput: number | null
  taxable: boolean | null
  manualDocDiscountAlloc: number | null
  manualChargeAlloc: number | null
}

export interface GrFormCharge {
  key: string
  label: string
  amount: number | null
}

export interface GrFormState {
  id: string | null
  outletId: string
  supplierId: string
  supplierRef: string
  noInvoice: boolean
  noInvoiceReason: string
  supplierInvoiceDate: string
  note: string
  docDiscountKind: DiscountKind
  docDiscountPct: string
  docDiscountInput: number | null
  charges: GrFormCharge[]
  ppnAmount: number | null
  allocMode: 'AUTO' | 'MANUAL'
  lines: GrFormLine[]
}

/** Minimal GR detail shape accepted by `fromGrDetail` (matches `getGrFn` output). */
export interface GrDetailLike {
  readonly id: string
  readonly outletId: string
  readonly supplierId: string
  readonly supplierRef: string | null
  readonly noInvoiceReason: string | null
  readonly supplierInvoiceDate: string | null
  readonly note: string | null
  readonly docDiscountType: 'PERCENT' | 'NOMINAL' | null
  readonly docDiscountPct: string | null
  readonly docDiscountInput: number | null
  readonly ppnAmount: number
  readonly allocMode: 'AUTO' | 'MANUAL'
  readonly charges: ReadonlyArray<{ readonly label: string; readonly amount: number }>
  readonly lines: ReadonlyArray<{
    readonly skuId: string
    readonly uomId: string
    readonly qty: string
    readonly qtyBonus: string
    readonly unitCost: number | null
    readonly lineValue: number
    readonly discountType: 'PERCENT' | 'NOMINAL' | null
    readonly discountPct: string | null
    readonly discountInput: number | null
    readonly taxable: boolean
    readonly docDiscountAlloc: number | null
    readonly chargeAlloc: number | null
  }>
}

const ZERO_QTY = parseQty('0')
const PERCENT_RE = /^\d{1,3}(\.\d{1,4})?$/

function newKey(): string {
  return globalThis.crypto.randomUUID()
}

function tryParseNonNegQty(raw: string): Qty | null {
  const s = raw.trim() || '0'
  try {
    const q = parseQty(s)
    return cmpQty(q, ZERO_QTY) >= 0 ? q : null
  } catch {
    return null
  }
}

function formatPctDisplay(raw: string | null): string {
  if (!raw) return ''
  return raw.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '')
}

/** Creates an empty GR line for the form or barcode scanner. */
export function emptyGrLine(): GrFormLine {
  return {
    key: newKey(),
    skuId: '',
    uomId: '',
    uomCode: '',
    qty: '',
    qtyBonus: '',
    priceMode: 'UNIT',
    unitCost: null,
    lineValue: null,
    discountKind: 'NONE',
    discountPct: '',
    discountInput: null,
    taxable: null,
    manualDocDiscountAlloc: null,
    manualChargeAlloc: null,
  }
}

/** Creates a blank charge row. */
export function emptyGrCharge(): GrFormCharge {
  return { key: newKey(), label: '', amount: null }
}

/** Creates an initial empty GR form state (BR-STK-034). */
export function emptyGrForm(): GrFormState {
  return {
    id: null,
    outletId: '',
    supplierId: '',
    supplierRef: '',
    noInvoice: false,
    noInvoiceReason: '',
    supplierInvoiceDate: '',
    note: '',
    docDiscountKind: 'NONE',
    docDiscountPct: '',
    docDiscountInput: null,
    charges: [],
    ppnAmount: null,
    allocMode: 'AUTO',
    lines: [emptyGrLine()],
  }
}

/** Normalizes user-typed percentage to scale-4 string (`"10"` → `"10.0000"`); null if invalid or > 100. */
export function toPercentString(raw: string): string | null {
  const s = raw.trim()
  if (!PERCENT_RE.test(s)) return null
  const [intPart, fracPart = ''] = s.split('.')
  const intVal = Number(intPart)
  if (intVal > 100 || (intVal === 100 && /[1-9]/.test(fracPart))) return null
  return `${intPart}.${fracPart.padEnd(4, '0')}`
}

/** Computes gross line value from the active price mode (`UNIT` or `TOTAL`). */
export function lineGrossValue(
  line: Pick<GrFormLine, 'priceMode' | 'unitCost' | 'lineValue' | 'qty'>,
  qtyValid: boolean,
): number | null {
  if (line.priceMode === 'TOTAL') {
    if (line.lineValue !== null) return line.lineValue
    const q = tryParseNonNegQty(line.qty)
    return q !== null && cmpQty(q, ZERO_QTY) === 0 ? 0 : null
  }
  if (!qtyValid) return null
  const q = tryParseNonNegQty(line.qty)
  if (q === null) return null
  if (cmpQty(q, ZERO_QTY) === 0) return 0
  return line.unitCost === null ? null : mulRound(toMoney(line.unitCost), q)
}

/** Runs live `computeGrCosts` preview over complete lines; `errorKey: null` when form inputs are incomplete. */
export function previewGrCosts(
  state: GrFormState,
  opts: { isPkp: boolean; taxableBySku: ReadonlyMap<string, boolean> },
): { ok: true; result: GrCostResult } | { ok: false; errorKey: string | null } {
  const activeLines = state.lines.filter((l) => l.skuId !== '')
  if (activeLines.length === 0) return { ok: false, errorKey: null }

  const costLines: GrCostLineInput[] = []
  for (let i = 0; i < activeLines.length; i += 1) {
    const l = activeLines[i]!
    const qty = tryParseNonNegQty(l.qty)
    const bonus = tryParseNonNegQty(l.qtyBonus)
    if (qty === null || bonus === null || cmpQty(qty, ZERO_QTY) + cmpQty(bonus, ZERO_QTY) <= 0) {
      return { ok: false, errorKey: null }
    }
    const gross = lineGrossValue(l, true)
    if (gross === null || gross < 0) return { ok: false, errorKey: null }

    let discountPct: string | null = null
    let discountInput = null as ReturnType<typeof toMoney> | null
    if (l.discountKind === 'PERCENT') {
      discountPct = toPercentString(l.discountPct)
      if (discountPct === null) return { ok: false, errorKey: null }
    } else if (l.discountKind === 'NOMINAL') {
      if (l.discountInput === null) return { ok: false, errorKey: null }
      discountInput = toMoney(l.discountInput)
    }

    costLines.push({
      lineNo: i + 1,
      lineValue: toMoney(gross),
      discountType: l.discountKind === 'NONE' ? null : l.discountKind,
      discountPct,
      discountInput,
      taxable: l.taxable ?? opts.taxableBySku.get(l.skuId) ?? true,
      manualDocDiscountAlloc:
        state.allocMode === 'MANUAL' && l.manualDocDiscountAlloc !== null ? toMoney(l.manualDocDiscountAlloc) : null,
      manualChargeAlloc:
        state.allocMode === 'MANUAL' && l.manualChargeAlloc !== null ? toMoney(l.manualChargeAlloc) : null,
    })
  }

  let docDiscountPct: string | null = null
  let docDiscountInput = null as ReturnType<typeof toMoney> | null
  if (state.docDiscountKind === 'PERCENT') {
    docDiscountPct = toPercentString(state.docDiscountPct)
    if (docDiscountPct === null) return { ok: false, errorKey: null }
  } else if (state.docDiscountKind === 'NOMINAL') {
    if (state.docDiscountInput === null) return { ok: false, errorKey: null }
    docDiscountInput = toMoney(state.docDiscountInput)
  }

  const chargeAmounts = state.charges
    .filter((c) => c.label.trim() !== '' || c.amount !== null)
    .map((c) => toMoney(c.amount ?? 0))

  try {
    const result = computeGrCosts({
      isPkp: opts.isPkp,
      allocMode: state.allocMode,
      docDiscountType: state.docDiscountKind === 'NONE' ? null : state.docDiscountKind,
      docDiscountPct,
      docDiscountInput,
      chargeAmounts,
      ppnAmount: toMoney(state.ppnAmount ?? 0),
      lines: costLines,
    })
    return { ok: true, result }
  } catch (e) {
    if (e instanceof GrCostError) return { ok: false, errorKey: e.key }
    throw e
  }
}

/** Converts form state to the `grDraftSchema` payload expected by `saveGrDraftFn`. */
export function toGrDraftInput(
  state: GrFormState,
  skus: ReadonlyArray<{ readonly skuId: string; readonly baseUomId: string; readonly taxable?: boolean }>,
) {
  const bySku = new Map(skus.map((s) => [s.skuId, s]))
  const docDiscType = state.docDiscountKind === 'NONE' ? null : state.docDiscountKind
  return {
    ...(state.id ? { id: state.id } : {}),
    outletId: state.outletId,
    supplierId: state.supplierId,
    supplierRef: state.noInvoice ? null : state.supplierRef.trim() || null,
    noInvoiceReason: state.noInvoice ? state.noInvoiceReason.trim() || null : null,
    supplierInvoiceDate: state.supplierInvoiceDate.trim() || null,
    note: state.note.trim() || null,
    docDiscountType: docDiscType,
    docDiscountPct: docDiscType === 'PERCENT' ? toPercentString(state.docDiscountPct) : null,
    docDiscountInput: docDiscType === 'NOMINAL' ? state.docDiscountInput : null,
    charges: state.charges
      .filter((c) => c.label.trim() !== '' || c.amount !== null)
      .map((c) => ({ label: c.label.trim(), amount: c.amount ?? 0 })),
    ppnAmount: state.ppnAmount ?? 0,
    allocMode: state.allocMode,
    lines: state.lines
      .filter((l) => l.skuId !== '')
      .map((l) => {
        const sku = bySku.get(l.skuId)
        const discType = l.discountKind === 'NONE' ? null : l.discountKind
        const manual = state.allocMode === 'MANUAL'
        return {
          skuId: l.skuId,
          uomId: l.uomId || sku!.baseUomId,
          qty: l.qty.trim() || '0',
          qtyBonus: l.qtyBonus.trim() || '0',
          unitCost: l.priceMode === 'UNIT' ? l.unitCost : null,
          lineValue: l.priceMode === 'TOTAL' ? l.lineValue : null,
          discountType: discType,
          discountPct: discType === 'PERCENT' ? toPercentString(l.discountPct) : null,
          discountInput: discType === 'NOMINAL' ? l.discountInput : null,
          taxable: l.taxable ?? sku?.taxable ?? true,
          manualDocDiscountAlloc: manual ? (l.manualDocDiscountAlloc ?? 0) : null,
          manualChargeAlloc: manual ? (l.manualChargeAlloc ?? 0) : null,
        }
      }),
  }
}

/** Hydrates editable form state from a stored GR detail (`DRAFT` re-edit). */
export function fromGrDetail(detail: GrDetailLike): GrFormState {
  const noInvoice = detail.noInvoiceReason !== null && detail.supplierRef === null
  return {
    id: detail.id,
    outletId: detail.outletId,
    supplierId: detail.supplierId,
    supplierRef: detail.supplierRef ?? '',
    noInvoice,
    noInvoiceReason: detail.noInvoiceReason ?? '',
    supplierInvoiceDate: detail.supplierInvoiceDate ?? '',
    note: detail.note ?? '',
    docDiscountKind: detail.docDiscountType ?? 'NONE',
    docDiscountPct: formatPctDisplay(detail.docDiscountPct),
    docDiscountInput: detail.docDiscountInput,
    charges: detail.charges.map((c) => ({ key: newKey(), label: c.label, amount: c.amount })),
    ppnAmount: detail.ppnAmount || null,
    allocMode: detail.allocMode,
    lines: detail.lines.map((l) => {
      const priceMode = l.unitCost !== null ? 'UNIT' : 'TOTAL'
      return {
        key: newKey(),
        skuId: l.skuId,
        uomId: l.uomId,
        uomCode: '',
        qty: l.qty,
        qtyBonus: Number(l.qtyBonus) === 0 ? '' : l.qtyBonus,
        priceMode,
        unitCost: priceMode === 'UNIT' ? l.unitCost : null,
        lineValue: priceMode === 'TOTAL' ? l.lineValue : null,
        discountKind: l.discountType ?? 'NONE',
        discountPct: formatPctDisplay(l.discountPct),
        discountInput: l.discountInput,
        taxable: l.taxable,
        manualDocDiscountAlloc: l.docDiscountAlloc,
        manualChargeAlloc: l.chargeAlloc,
      }
    }),
  }
}
