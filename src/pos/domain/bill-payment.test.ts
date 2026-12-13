import { describe, expect, it } from 'vitest'
import { FinalizeSalePayloadV2 } from '~/lib/contracts'
import { toMoney } from '~/lib/kernel'
import { calcSale } from '~/lib/sales-calc'
import type { LocalBillWithItems } from '../data/bill.repo'
import type { BillRecord } from '../db/types'
import { buildCartFromBill } from './bill-payment'
import { buildFinalizeSalePayload } from './build-finalize-payload'
import { toCalcInput } from './cart'

const uuid = (n: number) => `0192a000-0000-7000-8000-00000000a${String(n).padStart(3, '0')}`

function makeBillItem(id: string, productId: string, price: number, taxable: boolean): LocalBillWithItems['items'][number] {
  return {
    id,
    bill_id: uuid(1),
    tenant_id: uuid(2),
    line_no: 1,
    product_id: productId,
    sku_id: uuid(10),
    uom_id: uuid(11),
    sku_code: 'SKU-1',
    item_name: 'Item',
    uom_code: 'pcs',
    qty: '1',
    conversion_factor: '1',
    unit_price: price,
    price_source: 'OUTLET',
    is_open_price: false,
    taxable,
    product_type: 'MENU_FNB',
    track_stock: false,
    discount_type: null,
    discount_pct: null,
    discount_input: null,
    discount_approved_by: null,
    note: null,
    status: 'ACTIVE',
    created_event_id: uuid(90),
    modifiers: [],
    created_at_device: '2026-11-20T10:00:00.000Z',
    updated_at: '2026-11-20T10:00:00.000Z',
    deleted_at: null,
  }
}

describe('pos/domain/bill-payment', () => {
  it('maps PPN_PB1 bill items to taxCode and builds valid FinalizeSalePayloadV2 matching V-80', () => {
    const bill = {
      id: uuid(1),
      bill_ref: 'B-001',
      bill_discount_type: null,
      bill_discount_pct: null,
      bill_discount_input: null,
      customer_name: null,
      customer_phone: null,
      split_mode: null,
      share_index: null,
      share_count: null,
    } as unknown as BillRecord

    const pPb1 = uuid(60)
    const pPpn = uuid(61)
    const pEx = uuid(62)

    const billWithItems: LocalBillWithItems = {
      bill,
      items: [
        makeBillItem(uuid(20), pPb1, 20000, true),
        makeBillItem(uuid(21), pPpn, 10000, true),
        makeBillItem(uuid(22), pEx, 5000, false),
      ],
    }

    const lookup = (id: string | null | undefined) =>
      id === pPb1 ? 'PB1' : id === pPpn ? 'PPN' : id === pEx ? 'EXEMPT' : 'UNRESOLVED'

    const cart = buildCartFromBill({
      billWithItems,
      shiftId: uuid(3),
      finalizeId: uuid(4),
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PPN_PB1',
        taxRate: '0',
        ppnRate: '11.0000',
        pb1Rate: '10.0000',
        serviceChargeEnabled: true,
        serviceChargeRate: '5.0000',
        serviceChargeTaxable: true,
      },
      cashRoundingUnit: 0,
      taxRateId: null,
      nowIso: '2026-11-20T10:00:00.000Z',
      taxLookup: lookup,
    })

    expect(cart.lines[0]!.taxCode).toBe('PB1')
    expect(cart.lines[1]!.taxCode).toBe('PPN')
    expect(cart.lines[2]!.taxable).toBe(false)
    expect(cart.lines[2]!.taxCode).toBeUndefined()

    const calc = calcSale(toCalcInput(cart))
    expect(calc.grandTotal).toBe(39200)

    const built = buildFinalizeSalePayload({
      saleId: uuid(4),
      invoice: { invoiceNo: 'OUT01-POS01-1126-000001', prefix: 'OUT01-POS01', period: '1126', seq: 1 },
      deviceMeta: {
        tenantId: uuid(2),
        outletId: uuid(5),
        registerId: uuid(6),
        deviceId: uuid(7),
        shiftId: uuid(3),
        staffId: uuid(8),
        createdAtDevice: '2026-11-20T10:00:00.000Z',
        occurredAt: '2026-11-20T10:00:00.000Z',
        businessDate: '2026-11-20',
        clockOffsetMs: 0,
        catalogCursor: 1,
      },
      outletMeta: {
        legalEntityId: uuid(9),
        legalEntityNpwp: null,
        legalEntityIsPkp: true,
        receiptLocale: 'id-ID',
        timezone: 'Asia/Jakarta',
      },
      cart,
      payments: [{ methodId: uuid(30), methodCode: 'CASH', methodName: 'Tunai', kind: 'CASH', amount: toMoney(39200) }],
      lineIds: [uuid(40), uuid(41), uuid(42)],
      paymentIds: [uuid(50)],
    })

    const parsed = FinalizeSalePayloadV2.parse(built.payload)
    expect(parsed.sale.ppn_rate).toBe('11.0000')
    expect(parsed.sale.pb1_rate).toBe('10.0000')
    expect(parsed.lines.map((l) => l.tax_code)).toEqual(['PB1', 'PPN', undefined])
  })

  it('builds one SHARE line per tax group for EQUAL split under PPN_PB1 (V-83) and keeps 1 SHARE line for single-tax', () => {
    const pPb1 = uuid(60)
    const pPpn = uuid(61)
    const pEx = uuid(62)
    const parentBill = {
      id: uuid(1),
      bill_ref: 'B-001',
      bill_discount_type: null,
      bill_discount_pct: null,
      bill_discount_input: null,
      customer_name: null,
      customer_phone: null,
      split_mode: null,
      share_index: null,
      share_count: null,
    } as unknown as BillRecord
    const parentWithItems: LocalBillWithItems = {
      bill: parentBill,
      items: [
        makeBillItem(uuid(20), pPb1, 20000, true),
        makeBillItem(uuid(21), pPpn, 10000, true),
        makeBillItem(uuid(22), pEx, 5000, false),
      ],
    }
    const childBill = {
      ...parentBill,
      id: uuid(2),
      bill_ref: 'B-001-1',
      split_mode: 'EQUAL',
      parent_bill_id: uuid(1),
      share_index: 1,
      share_count: 3,
    } as unknown as BillRecord
    const lookup = (id: string | null | undefined) =>
      id === pPb1 ? 'PB1' : id === pPpn ? 'PPN' : id === pEx ? 'EXEMPT' : 'UNRESOLVED'

    const dualCart = buildCartFromBill({
      billWithItems: { bill: childBill, items: [] },
      parentBillWithItems: parentWithItems,
      siblingBills: [childBill],
      shiftId: uuid(3),
      finalizeId: uuid(4),
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PPN_PB1',
        taxRate: '0',
        ppnRate: '11.0000',
        pb1Rate: '10.0000',
        serviceChargeEnabled: true,
        serviceChargeRate: '5.0000',
        serviceChargeTaxable: true,
      },
      cashRoundingUnit: 0,
      taxRateId: null,
      nowIso: '2026-11-20T10:00:00.000Z',
      taxLookup: lookup,
    })

    const shareLines = dualCart.lines.filter((l) => l.lineKind === 'SHARE')
    expect(shareLines.map((l) => l.taxCode)).toEqual(['PB1', 'PPN', undefined])
    expect(shareLines.map((l) => l.taxable)).toEqual([true, true, false])
    expect(dualCart.equalShare?.groups).toHaveLength(3)

    // Verify FinalizeSalePayloadV2 for share 1..3 sums to 39,200
    const share1Payload = buildFinalizeSalePayload({
      saleId: uuid(4),
      invoice: { invoiceNo: 'OUT01-POS01-1126-000002', prefix: 'OUT01-POS01', period: '1126', seq: 2 },
      deviceMeta: {
        tenantId: uuid(2),
        outletId: uuid(5),
        registerId: uuid(6),
        deviceId: uuid(7),
        shiftId: uuid(3),
        staffId: uuid(8),
        createdAtDevice: '2026-11-20T10:00:00.000Z',
        occurredAt: '2026-11-20T10:00:00.000Z',
        businessDate: '2026-11-20',
        clockOffsetMs: 0,
        catalogCursor: 1,
      },
      outletMeta: {
        legalEntityId: uuid(9),
        legalEntityNpwp: null,
        legalEntityIsPkp: true,
        receiptLocale: 'id-ID',
        timezone: 'Asia/Jakarta',
      },
      cart: dualCart,
      payments: [{ methodId: uuid(30), methodCode: 'CASH', methodName: 'Tunai', kind: 'CASH', amount: toMoney(13067) }],
      lineIds: dualCart.lines.map((_, i) => uuid(40 + i)),
      paymentIds: [uuid(50)],
    })
    const parsedShare1 = FinalizeSalePayloadV2.parse(share1Payload.payload)
    const parsedShareLines = parsedShare1.lines.filter((l) => l.line_kind === 'SHARE')
    expect(parsedShareLines.map((l) => l.line_net)).toEqual([6667, 3334, 1667])
    expect(parsedShareLines.map((l) => l.service_alloc)).toEqual([333, 0, 0])
    expect(parsedShareLines.map((l) => l.tax_alloc)).toEqual([700, 366, 0])
    expect(parsedShareLines.map((l) => l.tax_code)).toEqual(['PB1', 'PPN', undefined])
    expect(parsedShare1.sale.net_subtotal).toBe(11668)
    expect(parsedShare1.sale.service_charge).toBe(333)
    expect(parsedShare1.sale.tax_amount).toBe(1066)
    expect(parsedShare1.sale.grand_total).toBe(13067)

    // Single-tax profile keeps 1 SHARE line
    const singleCart = buildCartFromBill({
      billWithItems: { bill: childBill, items: [] },
      parentBillWithItems: parentWithItems,
      siblingBills: [childBill],
      shiftId: uuid(3),
      finalizeId: uuid(4),
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PPN',
        taxRate: '11.0000',
        serviceChargeEnabled: false,
        serviceChargeRate: '0',
        serviceChargeTaxable: true,
      },
      cashRoundingUnit: 0,
      taxRateId: uuid(12),
      nowIso: '2026-11-20T10:00:00.000Z',
    })
    const singleShareLines = singleCart.lines.filter((l) => l.lineKind === 'SHARE')
    expect(singleShareLines).toHaveLength(1)
    expect(singleShareLines[0]!.taxable).toBe(true)
    expect(singleShareLines[0]!.taxCode).toBeUndefined()
  })
})
