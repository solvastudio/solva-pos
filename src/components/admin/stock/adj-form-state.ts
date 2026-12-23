import type { StockAdjustmentDirection, StockAdjustmentReason } from '~/modules/inventory/shared'
import { fillOrAppendLines } from './fill-or-append-lines'
import { addOneScanQty, scanMatchesUnit } from './stock-shared'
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
  productionOrderId: string | null
  note: string
  lines: AdjFormLine[]
}

export interface AdjDraftInputPayload {
  id?: string
  outletId: string
  reason: StockAdjustmentReason
  productionOrderId: string | null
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
    productionOrderId: null,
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
    productionOrderId: detail.productionOrderId,
    note: detail.note ?? '',
    lines: detail.lines.map((l) => ({
      key: nextKey(),
      skuId: l.skuId,
      uomId: l.uomId,
      uomCode: l.uomCode,
      qty: l.qty,
      direction:
        detail.reason === 'LAINNYA' || detail.reason === 'KOREKSI_PRODUKSI' || l.fromMenuSkuId
          ? l.direction
          : '',
      fromMenuSkuId: l.fromMenuSkuId,
      fromMenuPortions: l.fromMenuPortions,
      savedSku: { skuId: l.skuId, skuCode: l.skuCode, productName: l.productName, uomCode: l.uomCode },
    })),
  }
}

export function setReason(state: AdjFormState, reason: StockAdjustmentReason): AdjFormState {
  const isPerLine = (r: StockAdjustmentReason) => r === 'LAINNYA' || r === 'KOREKSI_PRODUKSI'
  const switching = isPerLine(state.reason) !== isPerLine(reason)
  const productionOrderId = reason === 'KOREKSI_PRODUKSI' ? state.productionOrderId : null
  if (reason === 'KOREKSI_PRODUKSI') {
    const plain = state.lines.filter((l) => !l.fromMenuSkuId)
    return {
      ...state,
      reason,
      productionOrderId,
      lines: (plain.length > 0 ? plain : [emptyAdjLine()]).map((l) =>
        switching ? { ...l, direction: '' } : l,
      ),
    }
  }
  return {
    ...state,
    reason,
    productionOrderId,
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
      direction:
        state.reason === 'LAINNYA' || state.reason === 'KOREKSI_PRODUKSI'
          ? (l.direction || null)
          : null,
      fromMenuSkuId: l.fromMenuSkuId,
      fromMenuPortions: l.fromMenuPortions,
    }))
  return {
    ...(state.id ? { id: state.id } : {}),
    outletId: state.outletId,
    reason: state.reason,
    productionOrderId: state.reason === 'KOREKSI_PRODUKSI' ? state.productionOrderId : null,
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

/** Puts one scan into the lines: one more of a matching line, else the first empty one or a new one. */
export function addScannedLine(
  state: AdjFormState,
  match: { skuId: string; uomId: string; uomCode: string; isBase: boolean },
): AdjFormState | 'QTY_INVALID' {
  const matchIdx = state.lines.findIndex(
    (l) => !l.fromMenuSkuId && l.skuId === match.skuId && scanMatchesUnit(l.uomId, match),
  )
  if (matchIdx !== -1) {
    const qty = addOneScanQty(state.lines[matchIdx]!.qty)
    if (!qty) return 'QTY_INVALID'
    return {
      ...state,
      lines: state.lines.map((l, i) =>
        i === matchIdx ? { ...l, uomId: match.uomId, uomCode: match.uomCode, qty } : l,
      ),
    }
  }
  const emptyIdx = state.lines.findIndex((l) => !l.skuId && !l.qty)
  const nextLine: AdjFormLine = {
    ...emptyAdjLine(),
    skuId: match.skuId,
    uomId: match.uomId,
    uomCode: match.uomCode,
    qty: '1',
  }
  return {
    ...state,
    lines:
      emptyIdx !== -1
        ? state.lines.map((l, i) => (i === emptyIdx ? nextLine : l))
        : [...state.lines, nextLine],
  }
}
