import { describe, expect, it } from 'vitest'
import { FinalizeSalePayloadV2 } from '~/lib/contracts'
import { toMoney } from '~/lib/kernel'
import { addItem, createEmptyCart, setBillDiscount, setLineDiscount, type CartState } from './cart'
import { buildFinalizeSalePayload } from './build-finalize-payload'

function mustOk<T extends { readonly ok: true; readonly cart: CartState } | { readonly ok: false; readonly error: string }>(res: T): CartState {
  if (!res.ok) throw new Error(`Cart error: ${res.error}`)
  return res.cart
}

const SALE_ID = '0192a000-0000-7000-8000-00000000e001'
const SHIFT_ID = '0192a000-0000-7000-8000-00000000e002'
const STAFF_ID = '0192a000-0000-7000-8000-00000000e003'
const TENANT_ID = '0192a000-0000-7000-8000-00000000e004'
const OUTLET_ID = '0192a000-0000-7000-8000-00000000e005'
const REG_ID = '0192a000-0000-7000-8000-00000000e006'
const DEV_ID = '0192a000-0000-7000-8000-00000000e007'
const LE_ID = '0192a000-0000-7000-8000-00000000e008'
const TR_ID = '0192a000-0000-7000-8000-00000000e009'
const PM_CASH = '0192a000-0000-7000-8000-00000000e010'
const PM_QRIS = '0192a000-0000-7000-8000-00000000e011'

const uuid = (n: number) => `0192a000-0000-7000-8000-00000000f${String(n).padStart(3, '0')}`

function baseMeta(cashRoundingUnit: 0 | 100 | 500 | 1000) {
  return {
    saleId: SALE_ID,
    invoice: {
      invoiceNo: 'OUT01-POS02-1126-000001',
      prefix: 'OUT01-POS02',
      period: '1126',
      seq: 1,
    },
    deviceMeta: {
      tenantId: TENANT_ID,
      outletId: OUTLET_ID,
      registerId: REG_ID,
      deviceId: DEV_ID,
      shiftId: SHIFT_ID,
      staffId: STAFF_ID,
      createdAtDevice: '2026-11-20T05:00:00.000Z',
      occurredAt: '2026-11-20T05:00:00.000Z',
      businessDate: '2026-11-20',
      clockOffsetMs: 0,
      catalogCursor: 10,
    },
    outletMeta: {
      legalEntityId: LE_ID,
      legalEntityNpwp: null,
      legalEntityIsPkp: false,
      receiptLocale: 'id-ID' as const,
      timezone: 'Asia/Jakarta' as const,
    },
    cashRoundingUnit,
  }
}

describe('pos/domain/build-finalize-payload (V-04, V-05, V-11, V-30)', () => {
  it('builds and verifies schema + calc invariants for V-04', () => {
    let cart = createEmptyCart({
      finalizeId: SALE_ID,
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PPN',
        taxRate: '11',
        serviceChargeEnabled: false,
        serviceChargeRate: '0',
        serviceChargeTaxable: true,
      },
      cashRoundingUnit: 100,
      taxRateId: TR_ID,
      createdAt: '2026-11-20T05:00:00.000Z',
      shiftId: SHIFT_ID,
    })
    cart = mustOk(addItem(
      cart,
      {
        skuId: uuid(1),
        productId: uuid(2),
        uomId: uuid(3),
        skuCode: 'KOP',
        itemName: 'Kopi',
        uomCode: 'pcs',
        conversionFactor: '1',
        taxable: true,
        productType: 'RETAIL',
        trackStock: true,
        allowFraction: false,
        price: { kind: 'PRICE', price: toMoney(18_500), source: 'OUTLET' },
      },
      { newId: uuid(4), qtyInput: '2' },
    ))
    cart = mustOk(addItem(
      cart,
      {
        skuId: uuid(5),
        productId: uuid(6),
        uomId: uuid(3),
        skuCode: 'GUL',
        itemName: 'Gula 1kg',
        uomCode: 'pcs',
        conversionFactor: '1',
        taxable: true,
        productType: 'RETAIL',
        trackStock: true,
        allowFraction: false,
        price: { kind: 'PRICE', price: toMoney(16_000), source: 'DEFAULT' },
      },
      { newId: uuid(7) },
    ))
    cart = mustOk(addItem(
      cart,
      {
        skuId: uuid(8),
        productId: uuid(9),
        uomId: uuid(3),
        skuCode: 'SUS',
        itemName: 'Susu UHT 1L',
        uomCode: 'pcs',
        conversionFactor: '1',
        taxable: true,
        productType: 'RETAIL',
        trackStock: true,
        allowFraction: false,
        price: { kind: 'PRICE', price: toMoney(17_900), source: 'OUTLET' },
      },
      { newId: uuid(10), qtyInput: '3' },
    ))
    cart = mustOk(setLineDiscount(cart, uuid(10), { type: 'PERCENT', pct: '10' }))

    const res = buildFinalizeSalePayload({
      ...baseMeta(100),
      cart,
      payments: [
        {
          methodId: PM_CASH,
          methodCode: 'CASH',
          methodName: 'Tunai',
          kind: 'CASH',
          amount: toMoney(150_000),
        },
      ],
      lineIds: [uuid(20), uuid(21), uuid(22)],
      paymentIds: [uuid(30)],
    })

    expect(res.verifyResult).toEqual({ ok: true, diffs: [] })
    expect(res.payload.sale.grand_total).toBe(112_476)
    expect(res.payload.sale.rounding).toBe(24)
    expect(res.payload.payments[0]?.is_rounding_settler).toBe(true)
    expect(res.payload.payments[0]?.change_given).toBe(37_500)
  })

  it('builds and verifies schema + calc invariants for V-11 mixed QRIS + Cash with bill discount', () => {
    let cart = createEmptyCart({
      finalizeId: SALE_ID,
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PB1',
        taxRate: '10',
        serviceChargeEnabled: true,
        serviceChargeRate: '5',
        serviceChargeTaxable: true,
      },
      cashRoundingUnit: 100,
      taxRateId: TR_ID,
      createdAt: '2026-11-20T05:00:00.000Z',
      shiftId: SHIFT_ID,
    })
    cart = mustOk(addItem(
      cart,
      {
        skuId: uuid(1),
        productId: uuid(2),
        uomId: uuid(3),
        skuCode: 'NGR',
        itemName: 'Nasi Goreng',
        uomCode: 'pcs',
        conversionFactor: '1',
        taxable: true,
        productType: 'RETAIL',
        trackStock: true,
        allowFraction: false,
        price: { kind: 'PRICE', price: toMoney(45_000), source: 'OUTLET' },
      },
      { newId: uuid(4), qtyInput: '2' },
    ))
    cart = mustOk(addItem(
      cart,
      {
        skuId: uuid(5),
        productId: uuid(6),
        uomId: uuid(3),
        skuCode: 'ETM',
        itemName: 'Es Teh Manis',
        uomCode: 'pcs',
        conversionFactor: '1',
        taxable: true,
        productType: 'RETAIL',
        trackStock: true,
        allowFraction: false,
        price: { kind: 'PRICE', price: toMoney(12_000), source: 'DEFAULT' },
      },
      { newId: uuid(7), qtyInput: '3' },
    ))
    cart = mustOk(addItem(
      cart,
      {
        skuId: uuid(8),
        productId: uuid(9),
        uomId: uuid(3),
        skuCode: 'AIR',
        itemName: 'Air Mineral',
        uomCode: 'pcs',
        conversionFactor: '1',
        taxable: false,
        productType: 'RETAIL',
        trackStock: true,
        allowFraction: false,
        price: { kind: 'PRICE', price: toMoney(8_000), source: 'DEFAULT' },
      },
      { newId: uuid(10) },
    ))
    cart = mustOk(setBillDiscount(cart, { type: 'NOMINAL', input: toMoney(15_000) }))

    const res = buildFinalizeSalePayload({
      ...baseMeta(100),
      cart,
      payments: [
        {
          methodId: PM_QRIS,
          methodCode: 'QRIS',
          methodName: 'QRIS',
          kind: 'NON_CASH',
          amount: toMoney(100_000),
          reference: 'QR-99',
        },
        {
          methodId: PM_CASH,
          methodCode: 'CASH',
          methodName: 'Tunai',
          kind: 'CASH',
          amount: toMoney(50_000),
        },
      ],
      lineIds: [uuid(20), uuid(21), uuid(22)],
      paymentIds: [uuid(30), uuid(31)],
    })

    expect(res.verifyResult).toEqual({ ok: true, diffs: [] })
    expect(res.payload.sale.grand_total).toBe(136_735)
    expect(res.payload.sale.rounding).toBe(-35)
    expect(res.payload.payments[0]?.is_rounding_settler).toBe(false)
    expect(res.payload.payments[1]?.is_rounding_settler).toBe(true)
    expect(res.payload.payments[1]?.change_given).toBe(13_300)
  })

  it('carries scanned_barcode on scanned lines and null on tapped lines without changing totals (BR-CAT-032)', () => {
    let cart = createEmptyCart({
      finalizeId: SALE_ID,
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PPN',
        taxRate: '11',
        serviceChargeEnabled: false,
        serviceChargeRate: '0',
        serviceChargeTaxable: true,
      },
      cashRoundingUnit: 100,
      taxRateId: TR_ID,
      createdAt: '2026-11-20T05:00:00.000Z',
      shiftId: SHIFT_ID,
    })
    cart = mustOk(addItem(
      cart,
      {
        skuId: uuid(1),
        productId: uuid(2),
        uomId: uuid(3),
        skuCode: 'KOP',
        itemName: 'Kopi',
        uomCode: 'pcs',
        conversionFactor: '1',
        taxable: true,
        productType: 'RETAIL',
        trackStock: true,
        allowFraction: false,
        price: { kind: 'PRICE', price: toMoney(18_500), source: 'OUTLET' },
        scannedBarcode: '8991001000002',
      },
      { newId: uuid(4), qtyInput: '2' },
    ))
    cart = mustOk(addItem(
      cart,
      {
        skuId: uuid(5),
        productId: uuid(6),
        uomId: uuid(3),
        skuCode: 'GUL',
        itemName: 'Gula 1kg',
        uomCode: 'pcs',
        conversionFactor: '1',
        taxable: true,
        productType: 'RETAIL',
        trackStock: true,
        allowFraction: false,
        price: { kind: 'PRICE', price: toMoney(16_000), source: 'DEFAULT' },
      },
      { newId: uuid(7) },
    ))
    cart = mustOk(addItem(
      cart,
      {
        skuId: uuid(8),
        productId: uuid(9),
        uomId: uuid(3),
        skuCode: 'SUS',
        itemName: 'Susu UHT 1L',
        uomCode: 'pcs',
        conversionFactor: '1',
        taxable: true,
        productType: 'RETAIL',
        trackStock: true,
        allowFraction: false,
        price: { kind: 'PRICE', price: toMoney(17_900), source: 'OUTLET' },
      },
      { newId: uuid(10), qtyInput: '3' },
    ))
    cart = mustOk(setLineDiscount(cart, uuid(10), { type: 'PERCENT', pct: '10' }))

    const res = buildFinalizeSalePayload({
      ...baseMeta(100),
      cart,
      payments: [
        {
          methodId: PM_CASH,
          methodCode: 'CASH',
          methodName: 'Tunai',
          kind: 'CASH',
          amount: toMoney(150_000),
        },
      ],
      lineIds: [uuid(20), uuid(21), uuid(22)],
      paymentIds: [uuid(30)],
    })

    expect(res.payload.lines[0]!.scanned_barcode).toBe('8991001000002')
    expect(res.payload.lines[1]!.scanned_barcode).toBeNull()
    expect(res.lineRecords[0]!.scanned_barcode).toBe('8991001000002')
    expect(res.payload.sale.grand_total).toBe(112_476)
  })

  it('builds FinalizeSale v2 lines for snapshotted ITEM, legacy null-snapshot line, and SHARE line (BR-CAT-044)', () => {
    const cfg = {
      priceTaxMode: 'EXCLUSIVE' as const,
      taxProfile: 'NONE' as const,
      taxRate: '0',
      serviceChargeEnabled: false,
      serviceChargeRate: '0',
      serviceChargeTaxable: true,
    }
    let cart = createEmptyCart({
      finalizeId: SALE_ID,
      config: cfg,
      cashRoundingUnit: 100,
      taxRateId: null,
      createdAt: '2026-11-20T05:00:00.000Z',
      shiftId: SHIFT_ID,
    })
    cart = mustOk(
      addItem(
        cart,
        {
          skuId: uuid(1),
          productId: uuid(2),
          uomId: uuid(3),
          skuCode: 'KOP',
          itemName: 'Kopi',
          uomCode: 'pcs',
          conversionFactor: '1',
          taxable: true,
          productType: 'RETAIL',
          trackStock: true,
          allowFraction: false,
          price: { kind: 'PRICE', price: toMoney(20_000), source: 'OUTLET' },
        },
        { newId: uuid(10), qtyInput: '1' },
      ),
    )
    // Simulate a legacy restored CartLine whose snapshot fields are missing
    const legacyCart: CartState = {
      ...cart,
      lines: [
        cart.lines[0]!,
        {
          ...cart.lines[0]!,
          id: uuid(11),
          lineNo: 2,
          skuId: uuid(4),
          productType: undefined,
          trackStock: undefined,
        },
      ],
    }

    const res = buildFinalizeSalePayload({
      ...baseMeta(100),
      cart: legacyCart,
      payments: [
        { methodId: PM_CASH, methodCode: 'CASH', methodName: 'Tunai', kind: 'CASH', amount: toMoney(40_000) },
      ],
      lineIds: [uuid(20), uuid(21)],
      paymentIds: [uuid(30)],
    })

    expect(() => FinalizeSalePayloadV2.parse(res.payload)).not.toThrow()
    expect(res.payload.lines[0]!.product_type).toBe('RETAIL')
    expect(res.payload.lines[0]!.track_stock).toBe(true)
    expect(res.payload.lines[1]!.product_type).toBeNull()
    expect(res.payload.lines[1]!.track_stock).toBeNull()

    // SHARE equal-split line carries null product_type & track_stock and passes v2 parse
    const shareCart: CartState = {
      ...cart,
      lines: [
        {
          ...cart.lines[0]!,
          id: 'share-1',
          lineNo: 1,
          lineKind: 'SHARE',
          skuId: null,
          productId: null,
          uomId: null,
          productType: null,
          trackStock: null,
        },
      ],
      equalShare: {
        shareIndex: 1,
        shareCount: 2,
        calc: {
          grossTotal: toMoney(20_000),
          lineDiscountTotal: toMoney(0),
          billDiscountTotal: toMoney(0),
          netSubtotal: toMoney(20_000),
          serviceCharge: toMoney(0),
          taxBase: toMoney(0),
          taxAmount: toMoney(0),
          dpp: toMoney(0),
          grandTotal: toMoney(20_000),
        },
      },
    }
    const shareRes = buildFinalizeSalePayload({
      ...baseMeta(100),
      cart: shareCart,
      payments: [
        { methodId: PM_CASH, methodCode: 'CASH', methodName: 'Tunai', kind: 'CASH', amount: toMoney(20_000) },
      ],
      lineIds: [uuid(22)],
      paymentIds: [uuid(31)],
    })
    expect(() => FinalizeSalePayloadV2.parse(shareRes.payload)).not.toThrow()
    expect(shareRes.payload.lines[0]!.product_type).toBeNull()
    expect(shareRes.payload.lines[0]!.track_stock).toBeNull()
    expect(shareRes.payload.sale.outlet_timezone).toBe('Asia/Jakarta')

    const makassarMeta = baseMeta(100)
    const makassarRes = buildFinalizeSalePayload({
      ...makassarMeta,
      outletMeta: { ...makassarMeta.outletMeta, timezone: 'Asia/Makassar' },
      cart: shareCart,
      payments: [
        { methodId: PM_CASH, methodCode: 'CASH', methodName: 'Tunai', kind: 'CASH', amount: toMoney(20_000) },
      ],
      lineIds: [uuid(23)],
      paymentIds: [uuid(32)],
    })
    expect(makassarRes.payload.sale.outlet_timezone).toBe('Asia/Makassar')
  })

  it('builds V-80 PPN_PB1 dual-tax payload with ppn_rate, pb1_rate, and per-line tax_code', () => {
    let cart = createEmptyCart({
      finalizeId: SALE_ID,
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
      createdAt: '2026-11-20T05:00:00.000Z',
      shiftId: SHIFT_ID,
    })
    cart = mustOk(addItem(
      cart,
      {
        skuId: uuid(1),
        productId: uuid(2),
        uomId: uuid(3),
        skuCode: 'MAKAN',
        itemName: 'Nasi Goreng',
        uomCode: 'porsi',
        conversionFactor: '1',
        taxable: true,
        effectiveTax: 'PB1',
        productType: 'MENU_FNB',
        trackStock: false,
        allowFraction: false,
        price: { kind: 'PRICE', price: toMoney(20_000), source: 'OUTLET' },
      },
      { newId: uuid(4), qtyInput: '1' },
    ))
    cart = mustOk(addItem(
      cart,
      {
        skuId: uuid(5),
        productId: uuid(6),
        uomId: uuid(3),
        skuCode: 'MERCH',
        itemName: 'Tumbler',
        uomCode: 'pcs',
        conversionFactor: '1',
        taxable: true,
        effectiveTax: 'PPN',
        productType: 'RETAIL',
        trackStock: true,
        allowFraction: false,
        price: { kind: 'PRICE', price: toMoney(10_000), source: 'OUTLET' },
      },
      { newId: uuid(7), qtyInput: '1' },
    ))
    cart = mustOk(addItem(
      cart,
      {
        skuId: uuid(8),
        productId: uuid(9),
        uomId: uuid(3),
        skuCode: 'AIR',
        itemName: 'Air Mineral',
        uomCode: 'pcs',
        conversionFactor: '1',
        taxable: false,
        effectiveTax: 'EXEMPT',
        productType: 'RETAIL',
        trackStock: false,
        allowFraction: false,
        price: { kind: 'PRICE', price: toMoney(5_000), source: 'OUTLET' },
      },
      { newId: uuid(10), qtyInput: '1' },
    ))
    const built = buildFinalizeSalePayload({
      ...baseMeta(0),
      cart,
      payments: [
        { methodId: PM_CASH, methodCode: 'CASH', methodName: 'Tunai', kind: 'CASH', amount: toMoney(39_200) },
      ],
      lineIds: [uuid(20), uuid(21), uuid(22)],
      paymentIds: [uuid(30)],
    })
    const parsed = FinalizeSalePayloadV2.parse(built.payload)
    expect(parsed.sale.tax_profile).toBe('PPN_PB1')
    expect(parsed.sale.ppn_rate).toBe('11.0000')
    expect(parsed.sale.pb1_rate).toBe('10.0000')
    expect(parsed.sale.tax_amount).toBe(3_200)
    expect(parsed.sale.grand_total).toBe(39_200)
    expect(parsed.lines[0]!.tax_code).toBe('PB1')
    expect(parsed.lines[1]!.tax_code).toBe('PPN')
    expect(parsed.lines[2]!.tax_code).toBeUndefined()
  })
})
