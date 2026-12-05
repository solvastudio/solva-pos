import { describe, expect, it } from 'vitest'
import { toBillPanelItemView } from './bill-panel-items'

describe('toBillPanelItemView', () => {
  it('maps snake_case bill item fields and modifiers to the panel view', () => {
    const view = toBillPanelItemView({
      id: 'item-1',
      line_no: 3,
      item_name: 'Es Teh',
      uom_code: 'GLS',
      qty: '2',
      unit_price: 8000,
      discount_type: 'PERCENT',
      discount_pct: '10',
      discount_input: null,
      note: 'less ice',
      status: 'ACTIVE',
      modifiers: [{ modifier_id: 'mod-1', name: 'Extra Sugar', price_delta: 2000, qty: 1 }],
    })

    expect(view).toEqual({
      id: 'item-1',
      lineNo: 3,
      itemName: 'Es Teh',
      uomCode: 'GLS',
      qty: '2',
      unitPrice: 8000,
      discountType: 'PERCENT',
      discountPct: '10',
      discountInput: null,
      note: 'less ice',
      status: 'ACTIVE',
      voidReasonText: null,
      modifiers: [{ modifierId: 'mod-1', name: 'Extra Sugar', priceDelta: 2000, qty: 1 }],
    })
  })

  it('keeps the void reason when present', () => {
    const view = toBillPanelItemView({
      id: 'item-2',
      line_no: 1,
      item_name: 'Nasi Goreng',
      uom_code: 'PRS',
      qty: '1',
      unit_price: 25000,
      discount_type: null,
      discount_pct: null,
      discount_input: null,
      note: null,
      status: 'VOIDED',
      void_reason_text: 'Wrong order',
      modifiers: [],
    })

    expect(view.voidReasonText).toBe('Wrong order')
    expect(view.modifiers).toEqual([])
  })
})
