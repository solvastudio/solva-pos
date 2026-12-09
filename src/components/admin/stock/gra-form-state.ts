import { allocateLR, toMoney } from '~/lib/kernel'
import type { GrAdjustmentQtyMode, GrAdjustmentReason } from '~/modules/inventory/shared'
import type { GraDetailView, GrLineNetViewRow } from './stock-doc-types'

/** One row of the GRA form = one line of the referenced goods receipt. */
export interface GraFormLine {
  grLineId: string
  lineNo: number
  skuId: string
  uomId: string
  baseUomCode?: string
  taxable: boolean
  /** Current net quantity of the GR line in base units (read-only display). */
  netQtyBase: string
  /** Net cost and PPN of the GR line; null without `inventory.view_cost`. Used as auto-split weights. */
  netCostValue: number | null
  netPpn: number | null
  /** Paid quantity of the GR line in base units; "fixed unit price" needs it > 0. */
  qtyBase: string
  qtyDelta: string
  qtyBonusDelta: string
  qtyMode: GrAdjustmentQtyMode | null
  /** Typed magnitude (>= 0) and sign of the value/PPN change. */
  valueAbs: number | null
  valueNegative: boolean
  ppnAbs: number | null
  ppnNegative: boolean
}

export interface GraFormState {
  id: string | null
  goodsReceiptId: string
  reason: GrAdjustmentReason
  note: string
  lines: GraFormLine[]
}

export interface GraDraftLinePayload {
  grLineId: string
  qtyDelta?: string
  qtyBonusDelta?: string
  qtyMode?: GrAdjustmentQtyMode | null
  valueDelta?: number
  ppnDelta?: number
}

export interface GraDraftInputPayload {
  id?: string
  goodsReceiptId: string
  reason: GrAdjustmentReason
  note: string | null
  lines: GraDraftLinePayload[]
}

export function defaultValueNegativeForReason(reason: GrAdjustmentReason): boolean {
  return reason === 'REBATE'
}

export function emptyGraForm(goodsReceiptId = ''): GraFormState {
  return {
    id: null,
    goodsReceiptId,
    reason: 'BIAYA_SUSULAN',
    note: '',
    lines: [],
  }
}

export type GraNetStateInput = Pick<
  GrLineNetViewRow,
  'grLineId' | 'lineNo' | 'skuId' | 'uomId' | 'baseUomCode' | 'taxable' | 'netQtyBase' | 'netCostValue' | 'netPpn' | 'qtyBase'
>

export function linesFromNetStates(
  views: readonly GraNetStateInput[],
  reason: GrAdjustmentReason = 'BIAYA_SUSULAN',
): GraFormLine[] {
  const defaultNegative = defaultValueNegativeForReason(reason)
  return views.map((v) => ({
    grLineId: v.grLineId,
    lineNo: v.lineNo,
    skuId: v.skuId,
    uomId: v.uomId,
    baseUomCode: v.baseUomCode,
    taxable: v.taxable,
    netQtyBase: v.netQtyBase,
    netCostValue: v.netCostValue,
    netPpn: v.netPpn,
    qtyBase: v.qtyBase,
    qtyDelta: '',
    qtyBonusDelta: '',
    qtyMode: null,
    valueAbs: null,
    valueNegative: defaultNegative,
    ppnAbs: null,
    ppnNegative: false,
  }))
}

function fromStoredQty(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed === '' || trimmed === '0' || /^0+\.0+$/.test(trimmed)) return ''
  return trimmed
}

export function fromGraDetail(detail: GraDetailView, views: readonly GrLineNetViewRow[]): GraFormState {
  const byGrLine = new Map(detail.lines.map((l) => [l.grLineId, l]))
  const baseLines = linesFromNetStates(views, detail.reason)
  const lines: GraFormLine[] = baseLines.map((line) => {
    const saved = byGrLine.get(line.grLineId)
    if (!saved) return line
    return {
      ...line,
      qtyDelta: fromStoredQty(saved.qtyDelta),
      qtyBonusDelta: fromStoredQty(saved.qtyBonusDelta),
      qtyMode: saved.qtyMode,
      valueAbs: saved.valueDelta !== 0 ? Math.abs(saved.valueDelta) : null,
      valueNegative: saved.valueDelta !== 0 ? saved.valueDelta < 0 : defaultValueNegativeForReason(detail.reason),
      ppnAbs: saved.ppnDelta !== 0 ? Math.abs(saved.ppnDelta) : null,
      ppnNegative: saved.ppnDelta < 0,
    }
  })
  return {
    id: detail.id,
    goodsReceiptId: detail.goodsReceiptId,
    reason: detail.reason,
    note: detail.note ?? '',
    lines,
  }
}

/** Copy of a canceled GRA as a new unsaved draft (BR-STK-047). */
export function copyGraToDraft(
  detail: GraDetailView,
  views: readonly GrLineNetViewRow[],
): { state: GraFormState; skippedLines: number } {
  return {
    state: { ...fromGraDetail(detail, views), id: null, note: '' },
    skippedLines: 0,
  }
}

function isZeroQtyText(raw: string): boolean {
  const t = raw.trim()
  if (t === '') return true
  const n = Number(t)
  return !Number.isNaN(n) && n === 0
}

function signedMoney(absVal: number | null, negative: boolean): number {
  if (absVal === null || absVal === 0) return 0
  return negative ? -absVal : absVal
}

export function toGraDraftInput(state: GraFormState): GraDraftInputPayload {
  const lines: GraDraftLinePayload[] = []

  for (const line of state.lines) {
    if (state.reason === 'KOREKSI_PPN') {
      const ppnDelta = signedMoney(line.ppnAbs, line.ppnNegative)
      if (ppnDelta === 0) continue
      lines.push({ grLineId: line.grLineId, ppnDelta })
      continue
    }

    const neg =
      state.reason === 'BIAYA_SUSULAN'
        ? false
        : state.reason === 'REBATE'
          ? true
          : line.valueNegative
    const valueDelta = signedMoney(line.valueAbs, neg)

    if (state.reason === 'KOREKSI_QTY') {
      const qtyZero = isZeroQtyText(line.qtyDelta)
      const bonusZero = isZeroQtyText(line.qtyBonusDelta)
      if (qtyZero && bonusZero && valueDelta === 0) continue
      const qtyDelta = line.qtyDelta.trim() || '0'
      const qtyBonusDelta = line.qtyBonusDelta.trim() || '0'
      lines.push({
        grLineId: line.grLineId,
        qtyDelta,
        qtyBonusDelta,
        ...(!qtyZero && line.qtyMode ? { qtyMode: line.qtyMode } : {}),
        ...(valueDelta !== 0 ? { valueDelta } : {}),
      })
      continue
    }

    // BIAYA_SUSULAN, REBATE, KOREKSI_HARGA
    if (valueDelta === 0) continue
    lines.push({ grLineId: line.grLineId, valueDelta })
  }

  return {
    ...(state.id ? { id: state.id } : {}),
    goodsReceiptId: state.goodsReceiptId,
    reason: state.reason,
    note: state.note.trim() || null,
    lines,
  }
}

export function autoSplit(total: number, weights: readonly number[]): number[] {
  if (weights.length === 0) return []
  const sum = weights.reduce((a, w) => a + w, 0)
  if (sum <= 0 || total === 0) return weights.map(() => 0)
  const ranks = weights.map((_, i) => i)
  if (total < 0) {
    return allocateLR(toMoney(-total), weights, ranks).map((x) => (x === 0 ? 0 : -x))
  }
  return allocateLR(toMoney(total), weights, ranks)
}
