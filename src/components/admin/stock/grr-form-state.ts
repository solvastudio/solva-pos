import type { GrLineNetViewRow, GrrDetailView } from './stock-doc-types'

export interface GrrFormLine {
  grLineId: string
  lineNo: number
  skuId: string
  uomId: string
  uomCode: string
  baseUomCode: string
  conversionFactor: string
  taxable: boolean
  netQtyBase: string
  qty: string
}

export interface GrrFormState {
  id: string | null
  goodsReceiptId: string
  ppnAmount: number | null
  ppnEdited: boolean
  note: string
  lines: GrrFormLine[]
}

export interface GrrDraftInputPayload {
  id?: string
  goodsReceiptId: string
  ppnAmount: number | null
  note: string | null
  lines: Array<{ grLineId: string; qty: string }>
}

export function emptyGrrForm(goodsReceiptId = ''): GrrFormState {
  return {
    id: null,
    goodsReceiptId,
    ppnAmount: null,
    ppnEdited: false,
    note: '',
    lines: [],
  }
}

export function grrLinesFromNetStates(views: readonly GrLineNetViewRow[]): GrrFormLine[] {
  return views.map((v) => ({
    grLineId: v.grLineId,
    lineNo: v.lineNo,
    skuId: v.skuId,
    uomId: v.uomId,
    uomCode: v.uomCode ?? '',
    baseUomCode: v.baseUomCode ?? '',
    conversionFactor: v.conversionFactor,
    taxable: v.taxable,
    netQtyBase: v.netQtyBase,
    qty: '',
  }))
}

export function fromGrrDetail(detail: GrrDetailView, views: readonly GrLineNetViewRow[]): GrrFormState {
  const byLine = new Map(detail.lines.map((l) => [l.grLineId, l]))
  return {
    id: detail.id,
    goodsReceiptId: detail.goodsReceiptId,
    ppnAmount: detail.ppnAmount,
    ppnEdited: true,
    note: detail.note ?? '',
    lines: grrLinesFromNetStates(views).map((line) => {
      const saved = byLine.get(line.grLineId)
      return saved ? { ...line, qty: saved.qty } : line
    }),
  }
}

/** Copy of a canceled GRR as a new unsaved draft (BR-STK-047). */
export function copyGrrToDraft(
  detail: GrrDetailView,
  views: readonly GrLineNetViewRow[],
): { state: GrrFormState; skippedLines: number } {
  return {
    state: { ...fromGrrDetail(detail, views), id: null, note: '', ppnEdited: false },
    skippedLines: 0,
  }
}

export function toGrrDraftInput(state: GrrFormState): GrrDraftInputPayload {
  const lines = state.lines
    .map((l) => ({ grLineId: l.grLineId, qty: l.qty.trim() }))
    .filter((l) => {
      if (l.qty === '') return false
      const n = Number(l.qty)
      return Number.isNaN(n) || n > 0
    })
  return {
    ...(state.id ? { id: state.id } : {}),
    goodsReceiptId: state.goodsReceiptId,
    ppnAmount: state.ppnEdited ? state.ppnAmount : null,
    note: state.note.trim() || null,
    lines,
  }
}
