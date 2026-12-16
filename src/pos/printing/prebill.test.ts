import { describe, expect, it } from 'vitest'
import { computeBillTotals } from '../domain/bill-totals'
import { encodeEscPos } from './escpos/encoder'
import { renderReceiptHtmlString } from './html-print/encoder'
import { renderReceiptDocText } from './layout'
import { buildPrebillDoc } from './prebill'
import { findPrinterProfile } from './printer-profiles'

describe('pos/printing/prebill', () => {
  it('renders a PRA-BILL document without invoice_no via both text, ESC/POS, and HTML encoders', () => {
    const items = [
      {
        item_name: 'Nasi Goreng',
        qty: '2',
        unit_price: 37000,
        taxable: true,
        discount_type: null,
        discount_pct: null,
        discount_input: null,
        status: 'ACTIVE' as const,
        modifiers: [{ name: 'Extra Sambal', price_delta: 2000, qty: 1 }],
      },
    ]
    const bill = {
      bill_discount_type: null,
      bill_discount_pct: null,
      bill_discount_input: null,
    }
    const totals = computeBillTotals({
      bill,
      items,
      cashRoundingUnit: 100,
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PB1',
        taxRate: '10',
        serviceChargeEnabled: false,
        serviceChargeRate: '0',
        serviceChargeTaxable: true,
      },
    })

    const doc = buildPrebillDoc({
      billRef: 'M05-0003',
      tableName: 'M05 — Meja 5',
      occurredAt: '2026-11-24T12:00:00.000Z',
      staffName: 'Rina',
      customerName: 'Tamu A',
      items,
      bill,
      totals,
      priceTaxMode: 'EXCLUSIVE',
      taxProfile: 'PB1',
      taxRate: '10',
      outlet: { name: 'Warung Solva', address: 'Jl. Merdeka 1', phone: null, timezone: 'Asia/Jakarta' },
      receiptSetting: null,
      locale: 'id-ID',
    })

    const text = renderReceiptDocText(doc, 32)
    expect(text).toContain('PRA-BILL')
    expect(text).toContain('M05-0003')
    expect(text).toContain('Extra Sambal')
    expect(text).not.toMatch(/OUT01-|INVOICE|CAS1-/)

    const bytes = encodeEscPos(doc, findPrinterProfile('escpos-58'))
    expect(bytes.length).toBeGreaterThan(20)

    const html = renderReceiptHtmlString(doc, 58)
    expect(html).toContain('PRA-BILL')
    expect(html).toContain('M05-0003')
  })

  it('prints the subtotal before the bill discount', () => {
    const items = [
      {
        item_name: 'Nasi Goreng',
        qty: '1',
        unit_price: 100_050,
        taxable: true,
        discount_type: null,
        discount_pct: null,
        discount_input: null,
        status: 'ACTIVE' as const,
        modifiers: [],
      },
    ]
    const bill = { bill_discount_type: 'NOMINAL' as const, bill_discount_pct: null, bill_discount_input: 10_000 }
    const config = {
      priceTaxMode: 'EXCLUSIVE' as const,
      taxProfile: 'NONE' as const,
      taxRate: '0',
      serviceChargeEnabled: false,
      serviceChargeRate: '0',
      serviceChargeTaxable: true,
    }
    const doc = buildPrebillDoc({
      billRef: 'M05-0004',
      tableName: 'M05',
      occurredAt: '2026-11-24T12:00:00.000Z',
      staffName: 'Rina',
      customerName: null,
      items,
      bill,
      totals: computeBillTotals({ bill, items, cashRoundingUnit: 100, config }),
      priceTaxMode: config.priceTaxMode,
      taxProfile: config.taxProfile,
      taxRate: config.taxRate,
      outlet: { name: 'Warung Solva', address: null, phone: null, timezone: 'Asia/Jakarta' },
      receiptSetting: null,
      locale: 'id-ID',
    })

    // 90.050 would round to 90.100 in cash, but the pre-bill shows the exact total only.
    expect(renderReceiptDocText(doc, 32)).toMatch(/Subtotal +100\.050\nDiskon bill +-10\.000\nTOTAL +90\.050/)
  })

  it('prints PB1 and PPN rows, * mark on PPN item, legend, and exact V-80 total on PPN_PB1 prebill', () => {
    const items = [
      {
        product_id: 'p-pb1',
        item_name: 'Nasi Goreng',
        qty: '1',
        unit_price: 20_000,
        taxable: true,
        discount_type: null,
        discount_pct: null,
        discount_input: null,
        status: 'ACTIVE' as const,
        modifiers: [],
      },
      {
        product_id: 'p-ppn',
        item_name: 'Tumbler',
        qty: '1',
        unit_price: 10_000,
        taxable: true,
        discount_type: null,
        discount_pct: null,
        discount_input: null,
        status: 'ACTIVE' as const,
        modifiers: [],
      },
      {
        product_id: 'p-ex',
        item_name: 'Air Mineral',
        qty: '1',
        unit_price: 5_000,
        taxable: false,
        discount_type: null,
        discount_pct: null,
        discount_input: null,
        status: 'ACTIVE' as const,
        modifiers: [],
      },
    ]
    const lookup = (id: string | null | undefined) =>
      id === 'p-pb1' ? 'PB1' : id === 'p-ppn' ? 'PPN' : id === 'p-ex' ? 'EXEMPT' : 'UNRESOLVED'
    const bill = { bill_discount_type: null, bill_discount_pct: null, bill_discount_input: null }
    const config = {
      priceTaxMode: 'EXCLUSIVE' as const,
      taxProfile: 'PPN_PB1' as const,
      taxRate: '0',
      ppnRate: '11.0000',
      pb1Rate: '10.0000',
      serviceChargeEnabled: true,
      serviceChargeRate: '5.0000',
      serviceChargeTaxable: true,
    }
    const doc = buildPrebillDoc({
      billRef: 'M05-0005',
      tableName: 'M05',
      occurredAt: '2026-11-24T12:00:00.000Z',
      staffName: 'Rina',
      customerName: null,
      items,
      bill,
      totals: computeBillTotals({ bill, items, cashRoundingUnit: 0, config, taxLookup: lookup }),
      priceTaxMode: config.priceTaxMode,
      taxProfile: config.taxProfile,
      taxRate: config.taxRate,
      ppnRate: config.ppnRate,
      pb1Rate: config.pb1Rate,
      serviceChargeRate: config.serviceChargeRate,
      taxLookup: lookup,
      outlet: { name: 'Warung Solva', address: null, phone: null, timezone: 'Asia/Jakarta' },
      receiptSetting: null,
      locale: 'id-ID',
    })

    const text = renderReceiptDocText(doc, 32)
    expect(text).toContain('Tumbler *')
    expect(text).not.toContain('Nasi Goreng *')
    expect(text).toMatch(/PB1 10% +2\.100\nPPN 11% +1\.100/)
    expect(text).toContain('* Barang kena PPN')
    expect(text).toMatch(/TOTAL +39\.200/)
    expect(text).toMatch(/Service charge 5% +/)
  })
})
