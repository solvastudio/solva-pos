/** Start values of the transfer form. The date is always today and is not part of this. */
export interface TransferFormInit {
  readonly fromId: string
  readonly toId: string
  readonly skuId: string
  readonly uom: { id: string; code: string } | null
  readonly qty: string
}

export const EMPTY_TRANSFER_FORM: TransferFormInit = { fromId: '', toId: '', skuId: '', uom: null, qty: '' }

export interface TransferCopySource {
  readonly fromOutletId: string
  readonly toOutletId: string
  readonly lines: ReadonlyArray<{ skuId: string; uomId: string; uomCode: string; qtyInput: string }>
}

/**
 * Copy of a one-line transfer as an unsaved form. Returns null for any other line count (the form has a
 * single line). When the item is no longer in the picker, the route is kept and the item is left empty.
 */
export function copyTransferToForm(
  source: TransferCopySource,
  activeSkuIds: ReadonlySet<string>,
): { init: TransferFormInit; skippedLines: number } | null {
  if (source.lines.length !== 1) return null
  const line = source.lines[0]!
  if (!activeSkuIds.has(line.skuId)) {
    return {
      init: { ...EMPTY_TRANSFER_FORM, fromId: source.fromOutletId, toId: source.toOutletId },
      skippedLines: 1,
    }
  }
  return {
    init: {
      fromId: source.fromOutletId,
      toId: source.toOutletId,
      skuId: line.skuId,
      uom: { id: line.uomId, code: line.uomCode },
      qty: line.qtyInput,
    },
    skippedLines: 0,
  }
}
