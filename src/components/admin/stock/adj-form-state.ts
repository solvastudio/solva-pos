import type { StockAdjustmentDirection, StockAdjustmentReason } from '~/modules/inventory/shared'
import { fillOrAppendLines } from './fill-or-append-lines'
import type { AdjDetailView, MenuWasteLineView, SavedSku } from './stock-doc-types'

export interface AdjFormLine {
  key: string
  skuId: string
  uomId: string
  uomCode: string
  qty: string
  direction: StockAdjustmentDirection | ''
  fromMenuSkuId: string | null
  fromMenuPortions: string | null
  /** Label of the SKU saved on the draft; shown when that SKU is no longer active. */
  savedSku?: SavedSku
}

export interface AdjFormState {
  id: string | null
  outletId: string
  reason: StockAdjustmentReason
  note: string
  lines: AdjFormLine[]
}

export interface AdjDraftInputPayload {
  id?: string
  outletId: string
  reason: StockAdjustmentReason
  note: string | null
  lines: Array<{
    skuId: string
    uomId: string
    qty: string
    direction: StockAdjustmentDirection | null
    fromMenuSkuId: string | null
    fromMenuPortions: string | null
  }>
}

let keySeq = 0
function nextKey(): string {
  keySeq += 1
  return `adj-line-${keySeq}`
}

export function emptyAdjLine(): AdjFormLine {
  return {
    key: nextKey(),
    skuId: '',
    uomId: '',
    uomCode: '',
    qty: '',
    direction: '',
    fromMenuSkuId: null,
    fromMenuPortions: null,
  }
}

export function emptyAdjForm(): AdjFormState {
  return {
    id: null,
    outletId: '',
    reason: 'RUSAK',
    note: '',
    lines: [emptyAdjLine()],
  }
}

/** Server limit of lines in one stock adjustment. */
export const ADJ_MAX_LINES = 500

/**
 * Adds one line per picked SKU (base unit, no quantity yet). Empty lines are filled first, the rest are
 * appended. Menu-waste lines are never touched.
 */
export function addPickedLines(state: AdjFormState, picked: readonly { skuId: string }[]): AdjFormState {
  const lines = fillOrAppendLines(
    state.lines,
    picked,
    (l) => l.skuId === '' && l.qty === '' && !l.fromMenuSkuId,
    (l, p) => ({ ...l, skuId: p.skuId, uomId: '', uomCode: '' }),
    (p) => ({ ...emptyAdjLine(), skuId: p.skuId }),
  )
  return { ...state, lines }
}

export function fromAdjDetail(detail: AdjDetailView): AdjFormState {
  return {
    id: detail.id,
    outletId: detail.outletId,
    reason: detail.reason,
    note: detail.note ?? '',
    lines: detail.lines.map((l) => ({
      key: nextKey(),
      skuId: l.skuId,
      uomId: l.uomId,
      uomCode: l.uomCode,
      qty: l.qty,
      direction: detail.reason === 'LAINNYA' || l.fromMenuSkuId ? l.direction : '',
      fromMenuSkuId: l.fromMenuSkuId,
      fromMenuPortions: l.fromMenuPortions,
      savedSku: { skuId: l.skuId, skuCode: l.skuCode, productName: l.productName, uomCode: l.uomCode },
    })),
  }
}

export function setReason(state: AdjFormState, reason: StockAdjustmentReason): AdjFormState {
  const switching = (state.reason === 'LAINNYA') !== (reason === 'LAINNYA')
  return {
    ...state,
    reason,
    lines: state.lines.map((l) =>
      l.fromMenuSkuId ? { ...l, direction: 'OUT' } : switching ? { ...l, direction: '' } : l,
    ),
  }
}

export function addMenuLines(
  state: AdjFormState,
  menuSkuId: string,
  portions: string,
  items: readonly MenuWasteLineView[],
): AdjFormState {
  const added: AdjFormLine[] = items.map((m) => ({
    key: nextKey(),
    skuId: m.skuId,
    uomId: m.uomId,
    uomCode: m.uomCode,
    qty: m.qty,
    direction: 'OUT',
    fromMenuSkuId: menuSkuId,
    fromMenuPortions: portions,
  }))
  const nonEmpty = state.lines.filter((l) => l.skuId !== '' || l.qty !== '')
  return {
    ...state,
    lines: [...nonEmpty, ...added],
  }
}

export function toAdjDraftInput(
  state: AdjFormState,
  skus: readonly { skuId: string; baseUomId: string }[],
): AdjDraftInputPayload {
  const baseBySku = new Map(skus.map((s) => [s.skuId, s.baseUomId]))
  const lines = state.lines
    .filter((l) => l.skuId !== '')
    .map((l) => ({
      skuId: l.skuId,
      uomId: l.uomId || baseBySku.get(l.skuId) || '',
      qty: l.qty.trim(),
      direction: state.reason === 'LAINNYA' ? (l.direction || null) : null,
      fromMenuSkuId: l.fromMenuSkuId,
      fromMenuPortions: l.fromMenuPortions,
    }))
  return {
    ...(state.id ? { id: state.id } : {}),
    outletId: state.outletId,
    reason: state.reason,
    note: state.note.trim() || null,
    lines,
  }
}

/** Copy of a stock adjustment (BR-STK-047). Menu-waste lines are returned as groups to re-expand from the current recipe. */
export function copyAdjToDraft(
  detail: AdjDetailView,
  activeSkuIds: ReadonlySet<string>,
): { state: AdjFormState; skippedLines: number; menuGroups: Array<{ menuSkuId: string; portions: string }> } {
  const base = fromAdjDetail(detail)
  const plain = base.lines.filter((l) => !l.fromMenuSkuId)
  const kept = plain.filter((l) => activeSkuIds.has(l.skuId))
  const groups = new Map<string, { menuSkuId: string; portions: string }>()
  for (const l of base.lines) {
    if (l.fromMenuSkuId && l.fromMenuPortions) {
      groups.set(`${l.fromMenuSkuId}|${l.fromMenuPortions}`, {
        menuSkuId: l.fromMenuSkuId,
        portions: l.fromMenuPortions,
      })
    }
  }
  return {
    state: { ...base, id: null, note: '', lines: kept.length > 0 ? kept : [emptyAdjLine()] },
    skippedLines: plain.length - kept.length,
    menuGroups: [...groups.values()],
  }
}
