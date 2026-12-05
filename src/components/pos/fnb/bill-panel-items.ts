import type { BillSnapshotItemRecord, BillSnapshotModifierRecord } from '~/pos/db/types'
import type { BillPanelItemView } from './BillItemRow'

/** Fields shared by local bill items and server bill snapshot items that the bill panel shows. */
export type BillItemViewSource = Pick<
  BillSnapshotItemRecord,
  | 'id'
  | 'line_no'
  | 'item_name'
  | 'uom_code'
  | 'qty'
  | 'unit_price'
  | 'discount_type'
  | 'discount_pct'
  | 'discount_input'
  | 'note'
  | 'status'
  | 'void_reason_text'
> & { readonly modifiers: readonly BillSnapshotModifierRecord[] }

/** Maps a stored bill item (local or snapshot) to the bill panel row view. */
export function toBillPanelItemView(it: BillItemViewSource): BillPanelItemView {
  return {
    id: it.id,
    lineNo: it.line_no,
    itemName: it.item_name,
    uomCode: it.uom_code,
    qty: it.qty,
    unitPrice: it.unit_price,
    discountType: it.discount_type,
    discountPct: it.discount_pct,
    discountInput: it.discount_input,
    note: it.note,
    status: it.status,
    voidReasonText: it.void_reason_text ?? null,
    modifiers: it.modifiers.map((m) => ({
      modifierId: m.modifier_id,
      name: m.name,
      priceDelta: m.price_delta,
      qty: m.qty,
    })),
  }
}
