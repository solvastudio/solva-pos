import { QTY_INPUT_INVALID } from '~/components/ui/QtyInput'
import { cmpQty, mulRound, parseQty, ratioRound, toMoney, type Qty } from '~/lib/kernel'
import {
  computeGrCosts,
  GrCostError,
  suggestGrPpn,
  type GrCostInput,
  type GrCostLineInput,
  type GrCostResult,
} from '~/modules/inventory/shared'
import { fillOrAppendLines } from './fill-or-append-lines'
import type { SavedSku } from './stock-doc-types'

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
  /** Label of the SKU saved on the draft; shown when that SKU is no longer active. */
  savedSku?: SavedSku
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
  pricesIncludePpn: boolean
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
  readonly pricesIncludePpn: boolean
  readonly allocMode: 'AUTO' | 'MANUAL'
  readonly charges: ReadonlyArray<{ readonly label: string; readonly amount: number }>
  readonly lines: ReadonlyArray<{
    readonly skuId: string
    readonly skuCode: string
    readonly productName: string
    readonly uomId: string
    readonly uomCode: string
    readonly qty: string
    readonly qtyBonus: string
    readonly unitCost: number | null
    readonly lineValueInput: number | null
    readonly lineValue: number
    readonly discountType: 'PERCENT' | 'NOMINAL' | null
    readonly discountPct: string | null
    readonly discountInput: number | null
    readonly taxable: boolean
    readonly docDiscountAllocInput: number | null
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

/** Line patch for a unit change: clears the typed unit price and gross value (BR-STK-051). */
export function unitChangePatch(uomId: string, uomCode: string): Partial<GrFormLine> {
  return { uomId, uomCode, unitCost: null, lineValue: null }
}

/**
 * Maps a line key to the 1-based number of the earlier line with the same SKU and unit (BR-STK-051).
 * An empty `uomId` means the SKU base unit.
 */
export function duplicateLineNumbers(
  lines: readonly Pick<GrFormLine, 'key' | 'skuId' | 'uomId'>[],
  baseUomBySku: ReadonlyMap<string, string>,
): Map<string, number> {
  const firstSeen = new Map<string, number>()
  const out = new Map<string, number>()
  lines.forEach((l, i) => {
    if (!l.skuId) return
    const unit = l.uomId || baseUomBySku.get(l.skuId) || ''
    const k = `${l.skuId}|${unit}`
    const prev = firstSeen.get(k)
    if (prev === undefined) firstSeen.set(k, i + 1)
    else out.set(l.key, prev)
  })
  return out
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
    pricesIncludePpn: false,
    allocMode: 'AUTO',
    lines: [emptyGrLine()],
  }
}

/** Server limit of lines in one goods receipt. */
export const GR_MAX_LINES = 200

/**
 * Adds one line per picked SKU (base unit, no quantity yet). Empty lines are filled first, the rest are
 * appended. `taxable` is copied from the SKU so cost previews and the suggested VAT are right at once.
 */
export function addPickedGrLines(
  state: GrFormState,
  picked: readonly { skuId: string; taxable: boolean }[],
): GrFormState {
  const lines = fillOrAppendLines(
    state.lines,
    picked,
    (l) => l.skuId === '' && l.qty === '',
    (l, p) => ({ ...l, skuId: p.skuId, uomId: '', uomCode: '', taxable: p.taxable }),
    (p) => ({ ...emptyGrLine(), skuId: p.skuId, taxable: p.taxable }),
  )
  return { ...state, lines }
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

/** Builds the value-chain input from the form; `null` while any active line or discount is incomplete. */
export function buildGrCostInput(
  state: GrFormState,
  opts: { isPkp: boolean; taxableBySku: ReadonlyMap<string, boolean> },
): GrCostInput | null {
  const activeLines = state.lines.filter((l) => l.skuId !== '')
  if (activeLines.length === 0) return null

  const costLines: GrCostLineInput[] = []
  for (let i = 0; i < activeLines.length; i += 1) {
    const l = activeLines[i]!
    const qty = tryParseNonNegQty(l.qty)
    const bonus = tryParseNonNegQty(l.qtyBonus)
    if (qty === null || bonus === null || cmpQty(qty, ZERO_QTY) + cmpQty(bonus, ZERO_QTY) <= 0) {
      return null
    }
    const gross = lineGrossValue(l, true)
    if (gross === null || gross < 0) return null

    let discountPct: string | null = null
    let discountInput = null as ReturnType<typeof toMoney> | null
    if (l.discountKind === 'PERCENT') {
      discountPct = toPercentString(l.discountPct)
      if (discountPct === null) return null
    } else if (l.discountKind === 'NOMINAL') {
      if (l.discountInput === null) return null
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
    if (docDiscountPct === null) return null
  } else if (state.docDiscountKind === 'NOMINAL') {
    if (state.docDiscountInput === null) return null
    docDiscountInput = toMoney(state.docDiscountInput)
  }

  const chargeAmounts = state.charges
    .filter((c) => c.label.trim() !== '' || c.amount !== null)
    .map((c) => toMoney(c.amount ?? 0))

  return {
    isPkp: opts.isPkp,
    allocMode: state.allocMode,
    docDiscountType: state.docDiscountKind === 'NONE' ? null : state.docDiscountKind,
    docDiscountPct,
    docDiscountInput,
    chargeAmounts,
    ppnAmount: toMoney(state.ppnAmount ?? 0),
    pricesIncludePpn: state.pricesIncludePpn,
    lines: costLines,
  }
}

/** Runs live `computeGrCosts` preview over complete lines; `errorKey: null` when form inputs are incomplete. */
export function previewGrCosts(
  state: GrFormState,
  opts: { isPkp: boolean; taxableBySku: ReadonlyMap<string, boolean> },
):
  | { ok: true; result: GrCostResult; typedDocDiscountAmount: number }
  | { ok: false; errorKey: string | null } {
  const input = buildGrCostInput(state, opts)
  if (input === null) return { ok: false, errorKey: null }
  try {
    const result = computeGrCosts(input)
    // Manual allocations are typed in the same terms as the prices, so compare them with the unconverted discount.
    const typedDocDiscountAmount = state.pricesIncludePpn
      ? computeGrCosts({ ...input, ppnAmount: toMoney(0), pricesIncludePpn: false }).docDiscountAmount
      : result.docDiscountAmount
    return { ok: true, result, typedDocDiscountAmount }
  } catch (e) {
    if (e instanceof GrCostError) return { ok: false, errorKey: e.key }
    throw e
  }
}

/** PPN suggestion for the form (BR-STK-049); `null` when there is no rate or the lines are incomplete. */
export function suggestGrFormPpn(
  state: GrFormState,
  opts: { isPkp: boolean; taxableBySku: ReadonlyMap<string, boolean>; rate: string | null },
): number | null {
  if (opts.rate === null) return null
  const input = buildGrCostInput(state, opts)
  if (input === null) return null
  try {
    return suggestGrPpn(input, opts.rate)
  } catch (e) {
    if (e instanceof GrCostError) return null
    throw e
  }
}

/** Fingerprint of the fields whose change re-applies the PPN suggestion (BR-STK-049); excludes invoice data, note, charges and PPN itself. */
export function grPpnTriggerKey(state: GrFormState, supplierId: string): string {
  return JSON.stringify([
    state.outletId,
    supplierId,
    state.pricesIncludePpn,
    state.allocMode,
    state.docDiscountKind,
    state.docDiscountPct,
    state.docDiscountInput,
    state.lines.map((l) => [
      l.skuId, l.uomId, l.qty, l.qtyBonus, l.priceMode, l.unitCost, l.lineValue,
      l.discountKind, l.discountPct, l.discountInput, l.taxable, l.manualDocDiscountAlloc, l.manualChargeAlloc,
    ]),
  ])
}

/**
 * Unit price and gross value shown side by side (DESIGN SCR-A06): the typed one as is, the other derived
 * from the quantity (`null` while it cannot be derived). The derived unit price is for display only.
 */
export function grLinePricePair(
  line: Pick<GrFormLine, 'priceMode' | 'qty' | 'unitCost' | 'lineValue'>,
): { unitCost: number | null; lineValue: number | null } {
  const qty = line.qty.trim() === '' ? null : tryParseNonNegQty(line.qty)
  if (line.priceMode === 'UNIT') {
    const gross = line.unitCost !== null && qty !== null ? mulRound(toMoney(line.unitCost), qty) : null
    return { unitCost: line.unitCost, lineValue: gross }
  }
  const unit =
    line.lineValue !== null && qty !== null && cmpQty(qty, ZERO_QTY) > 0
      ? ratioRound(toMoney(line.lineValue), '1', qty)
      : null
  return { unitCost: unit, lineValue: line.lineValue }
}

export type GrFormErrorField = 'outlet' | 'supplier' | 'supplierRef' | 'noInvoiceReason' | 'lines' | 'qty'

/**
 * Client-side checks run on Save/Post (DESIGN CMP-28), in form order so the first entry is focused.
 * `qty` points at the first line whose quantity text the locale parser rejected.
 */
export function validateGrForm(
  state: GrFormState,
  supplierId: string,
  mode: 'draft' | 'post',
): { field: GrFormErrorField; focusId: string }[] {
  const out: { field: GrFormErrorField; focusId: string }[] = []
  if (state.outletId === '') out.push({ field: 'outlet', focusId: 'gr-outlet' })
  if (supplierId === '') out.push({ field: 'supplier', focusId: 'gr-supplier' })
  if (mode === 'post' && state.noInvoice && state.noInvoiceReason.trim() === '') {
    out.push({ field: 'noInvoiceReason', focusId: 'gr-no-inv-reason' })
  }
  if (mode === 'post' && !state.noInvoice && state.supplierRef.trim() === '') {
    out.push({ field: 'supplierRef', focusId: 'gr-inv-no' })
  }
  if (!state.lines.some((l) => l.skuId !== '')) out.push({ field: 'lines', focusId: `gr-sku-${state.lines[0]?.key ?? ''}` })
  const badQty = state.lines.find((l) => l.qty === QTY_INPUT_INVALID || l.qtyBonus === QTY_INPUT_INVALID)
  if (badQty) {
    out.push({ field: 'qty', focusId: badQty.qty === QTY_INPUT_INVALID ? `gr-qty-${badQty.key}` : `gr-bonus-${badQty.key}` })
  }
  return out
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
    pricesIncludePpn: state.pricesIncludePpn,
    allocMode: state.allocMode,
    lines: state.lines
      .filter((l) => l.skuId !== '')
      .map((l) => {
        const sku = bySku.get(l.skuId)
        const discType = l.discountKind === 'NONE' ? null : l.discountKind
        const manual = state.allocMode === 'MANUAL'
        return {
          skuId: l.skuId,
          uomId: l.uomId || sku?.baseUomId || '',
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
    pricesIncludePpn: detail.pricesIncludePpn,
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
        lineValue: priceMode === 'TOTAL' ? (l.lineValueInput ?? l.lineValue) : null,
        discountKind: l.discountType ?? 'NONE',
        discountPct: formatPctDisplay(l.discountPct),
        discountInput: l.discountInput,
        taxable: l.taxable,
        manualDocDiscountAlloc: l.docDiscountAllocInput ?? l.docDiscountAlloc,
        manualChargeAlloc: l.chargeAlloc,
        savedSku: { skuId: l.skuId, skuCode: l.skuCode, productName: l.productName, uomCode: l.uomCode },
      }
    }),
  }
}

/** Copy of a GR as a new unsaved draft (BR-STK-047): no invoice data, PPN and note cleared, inactive SKUs skipped. */
export function copyGrToDraft(
  detail: GrDetailLike,
  opts: { activeSkuIds: ReadonlySet<string>; activeSupplierIds: ReadonlySet<string> },
): { state: GrFormState; skippedLines: number; supplierCleared: boolean } {
  const base = fromGrDetail(detail)
  const kept = base.lines.filter((l) => opts.activeSkuIds.has(l.skuId))
  const skippedLines = base.lines.length - kept.length
  const supplierCleared = !opts.activeSupplierIds.has(base.supplierId)
  const resetManual = base.allocMode === 'MANUAL' && skippedLines > 0
  const finalLines = (kept.length > 0 ? kept : [emptyGrLine()]).map((l) =>
    resetManual ? { ...l, manualDocDiscountAlloc: null, manualChargeAlloc: null } : l,
  )
  return {
    state: {
      ...base,
      id: null,
      supplierId: supplierCleared ? '' : base.supplierId,
      supplierRef: '',
      noInvoice: false,
      noInvoiceReason: '',
      supplierInvoiceDate: '',
      note: '',
      ppnAmount: null,
      allocMode: resetManual ? 'AUTO' : base.allocMode,
      lines: finalLines,
    },
    skippedLines,
    supplierCleared,
  }
}
