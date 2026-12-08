import type { BillSnapshotItemRecord, BillSnapshotModifierRecord } from '~/pos/db/types'
import type { CartState } from '~/pos/domain/cart'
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

type CartLine = CartState['lines'][number]

/**
 * Cart-shaped view of the active bill items, only for the discount dialog (role limit and line picker).
 * It never reaches a sale: ids stand in for SKU, product and unit.
 */
export function buildBillDiscountCart(
  billId: string,
  items: readonly BillPanelItemView[],
  cfg: Pick<CartState, 'config' | 'cashRoundingUnit'>,
  nowIso: string,
): CartState {
  return {
    finalizeId: billId,
    lines: items
      .filter((i) => i.status === 'ACTIVE')
      .map((i, idx) => ({
        id: i.id,
        lineNo: idx + 1,
        skuId: i.id,
        productId: i.id,
        uomId: i.id,
        skuCode: i.id,
        itemName: i.itemName,
        uomCode: i.uomCode,
        qty: i.qty as CartLine['qty'],
        conversionFactor: '1' as CartLine['conversionFactor'],
        qtyBase: i.qty as CartLine['qtyBase'],
        unitPrice: i.unitPrice as CartLine['unitPrice'],
        priceSource: 'TENANT_DEFAULT',
        isOpenPrice: false,
        taxable: true,
        allowFraction: true,
      })),
    config: cfg.config,
    cashRoundingUnit: cfg.cashRoundingUnit,
    taxRateId: null,
    createdAt: nowIso,
    shiftId: null,
  }
}
