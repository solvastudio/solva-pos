import { afterEach, describe, expect, it } from 'vitest'
import { parseCommandPayload } from '~/lib/contracts'
import { toMoney } from '~/lib/kernel'
import { setMeta } from '../../data/meta.repo'
import { getSaleWithDetails } from '../../data/sale.repo'
import { deleteTenantDbForTests, openTenantDb } from '../../db/solva-db'
import type { CreditNoteLineRecord, CreditNoteRecord, CreditNoteRefundRecord, SaleRecord } from '../../db/types'
import { addItem, createEmptyCart, setLineDiscount } from '../../domain/cart'
import { closeShift } from '../shift/close-shift'
import { openShift } from '../shift/open-shift'
import { createCreditNote, CreateCreditNoteError } from './create-credit-note'
import { finalizeSale } from './finalize-sale'

const T1 = '0192a000-0000-7000-8000-00000000a101'
const OUT = '0192a000-0000-7000-8000-00000000a102'
const REG = '0192a000-0000-7000-8000-00000000a103'
const DEV = '0192a000-0000-7000-8000-00000000a104'
const STAFF = '0192a000-0000-7000-8000-00000000a105'
const SUP = '0192a000-0000-7000-8000-00000000a106'
const LE = '0192a000-0000-7000-8000-00000000a107'
const TR = '0192a000-0000-7000-8000-00000000a108'
const PM_CASH = '0192a000-0000-7000-8000-00000000a109'
const UOM_PCS = '0192a000-0000-7000-8000-00000000a110'
const UOM_KG = '0192a000-0000-7000-8000-00000000a111'

afterEach(async () => {
  await deleteTenantDbForTests(T1)
})

async function setupBase() {
  const db = await openTenantDb(T1)
  await setMeta(db, 'device', {
    device_id: DEV,
    credential: 'c',
    credential_expires_at: '2027-01-01T00:00:00.000Z',
    tenant_id: T1,
    slug: 'demo',
    register_id: REG,
    outlet_id: OUT,
    register_type: 'CASHIER',
  })
  await setMeta(db, 'clock', {
    offset_ms: 0,
    offset_at: '2026-11-20T00:00:00.000Z',
    max_seen_time: '2026-11-20T00:00:00.000Z',
  })
  await db.legal_entity.put({ id: LE, name: 'PT', npwp: null, is_pkp: false, deleted_at: null })
  await db.outlet.put({
    id: OUT,
    legal_entity_id: LE,
    code: 'OUT01',
    name: 'Outlet 01',
    timezone: 'Asia/Jakarta',
    day_cutoff_time: '04:00',
    price_tax_mode: 'EXCLUSIVE',
    tax_profile: 'PPN',
    cash_rounding_unit: 100,
    deleted_at: null,
  })
  await db.tax_rate_history.put({
    id: TR,
    tax_code: 'PPN',
    outlet_id: null,
    outlet_key: '*',
    effective_from: '2025-01-01',
    rate: '11.0000',
    deleted_at: null,
  })
  await db.register_invoice_prefix.put({
    id: 'p1',
    register_id: REG,
    effective_month: '2026-11-01',
    invoice_prefix: 'OUT01-POS02',
    deleted_at: null,
  })
  await db.uom.bulkPut([
    { id: UOM_PCS, code: 'pcs', name: 'Pcs', allow_fraction: false, deleted_at: null },
    { id: UOM_KG, code: 'kg', name: 'Kg', allow_fraction: true, deleted_at: null },
  ])
  return db
}

describe('pos/usecases/sales/create-credit-note (V-18, V-23, partial returns)', () => {
  it('computes V-18 (1 of 3 Susu -> 17,900 cash, NK-1126-000001), enforces remaining qty & 3-month window, and handles 3.333/3.333/3.334 decimal splits', async () => {
    const db = await setupBase()
    const saleNow = () => Date.parse('2026-11-20T08:00:00.000Z')
    await openShift(db, { openingCash: 500_000, staffId: STAFF }, { nowMs: saleNow })

    let cart = createEmptyCart({
      finalizeId: '0192a000-0000-7000-8000-00000000a201',
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PPN',
        taxRate: '11',
        serviceChargeEnabled: false,
        serviceChargeRate: '0',
        serviceChargeTaxable: true,
      },
      cashRoundingUnit: 100,
      taxRateId: TR,
      createdAt: '2026-11-20T08:00:00.000Z',
      shiftId: null,
    })

    // Line 1: Susu UHT 1L x3 @ 17,900 with 10% line discount (V-04/V-18)
    const rSusu = addItem(
      cart,
      {
        skuId: '0192a000-0000-7000-8000-00000000a301',
        productId: '0192a000-0000-7000-8000-00000000a302',
        uomId: UOM_PCS,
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
      { newId: '0192a000-0000-7000-8000-00000000a303', qtyInput: '3' },
    )
    if (!rSusu.ok) throw new Error('expected ok')
    const dSusu = setLineDiscount(rSusu.cart, rSusu.touchedLineId, { type: 'PERCENT', pct: '10' })
    if (!dSusu.ok) throw new Error('expected ok')
    cart = dSusu.cart

    // Line 2: Beras 10 kg @ 15,000
    const rBeras = addItem(
      cart,
      {
        skuId: '0192a000-0000-7000-8000-00000000a401',
        productId: '0192a000-0000-7000-8000-00000000a402',
        uomId: UOM_KG,
        skuCode: 'BRS',
        itemName: 'Beras',
        uomCode: 'kg',
        conversionFactor: '1',
        taxable: false,
        productType: 'RETAIL',
        trackStock: true,
        allowFraction: true,
        price: { kind: 'PRICE', price: toMoney(15_000), source: 'DEFAULT' },
      },
      { newId: '0192a000-0000-7000-8000-00000000a403', qtyInput: '10' },
    )
    if (!rBeras.ok) throw new Error('expected ok')
    cart = rBeras.cart

    const fin = await finalizeSale(
      db,
      {
        cart,
        payments: [
          {
            methodId: PM_CASH,
            methodCode: 'CASH',
            methodName: 'Tunai',
            kind: 'CASH',
            amount: toMoney(300_000),
          },
        ],
        staffId: STAFF,
      },
      { nowMs: saleNow },
    )

    const details = await getSaleWithDetails(db, fin.saleId)
    const susuLineId = details!.lines[0]!.id
    const berasLineId = details!.lines[1]!.id

    // V-18: Return 1 of 3 Susu -> net 16,110 + tax 1,772 = 17,882 -> cash 17,900
    const nk1 = await createCreditNote(
      db,
      {
        source: { kind: 'LOCAL', saleId: fin.saleId },
        lines: [{ saleLineId: susuLineId, qtyReturn: '1', disposition: 'KEMBALI_STOK' }],
        reasonCode: 'CUSTOMER_REQUEST',
        reasonText: 'Wrong flavor',
        staffId: STAFF,
        approverId: SUP,
        refundMethod: { id: PM_CASH, code: 'CASH', name: 'Tunai', kind: 'CASH' },
      },
      { nowMs: saleNow },
    )

    expect(nk1.creditNote.cn_no).toBe('OUT01-POS02-NK-1126-000001')
    expect(nk1.creditNote.net_total).toBe(16_110)
    expect(nk1.creditNote.tax_total).toBe(1_772)
    expect(nk1.creditNote.refund_gross).toBe(17_882)
    expect(nk1.creditNote.rounding).toBe(18)
    expect(nk1.totalRefund).toBe(17_900)

    const cmds = await db.outbox_command.toArray()
    const cnCmd = cmds.find((c) => c.type === 'FinalizeCreditNote')
    expect(cnCmd!.depends_on).toEqual([fin.saleId])
    expect(() => parseCommandPayload('FinalizeCreditNote', 1, cnCmd!.payload)).not.toThrow()
    const retAudit = cmds.find(
      (c) =>
        c.type === 'AppendAudit' &&
        (c.payload as { entry: { action: string } }).entry.action === 'return.created',
    )
    expect((retAudit!.payload as { entry: { entity_label: string } }).entry.entity_label).toBe(
      fin.invoiceNo,
    )

    // Exceeds remaining Susu qty (3 - 1 = 2 remaining) -> rejected
    await expect(
      createCreditNote(
        db,
        {
          source: { kind: 'LOCAL', saleId: fin.saleId },
          lines: [{ saleLineId: susuLineId, qtyReturn: '2.5' }],
          reasonCode: 'CUSTOMER_REQUEST',
          staffId: STAFF,
          approverId: SUP,
          refundMethod: { id: PM_CASH, code: 'CASH', name: 'Tunai', kind: 'CASH' },
        },
        { nowMs: saleNow },
      ),
    ).rejects.toMatchObject({ code: 'EXCEEDS_REMAINING_QTY' } satisfies Partial<CreateCreditNoteError>)

    // Three sequential fractional returns on Beras 10 kg: 3.333 + 3.333 + 3.334
    for (const [idx, qty] of (['3.333', '3.333', '3.334'] as const).entries()) {
      const nkB = await createCreditNote(
        db,
        {
          source: { kind: 'LOCAL', saleId: fin.saleId },
          lines: [{ saleLineId: berasLineId, qtyReturn: qty }],
          reasonCode: 'DAMAGED',
          staffId: STAFF,
          approverId: SUP,
          refundMethod: { id: PM_CASH, code: 'CASH', name: 'Tunai', kind: 'CASH' },
        },
        { nowMs: saleNow },
      )
      expect(nkB.lines[0]!.is_final_return).toBe(idx === 2)
      expect(nkB.creditNote.outlet_timezone).toBe('Asia/Jakarta')
    }

    // Total refunded net across 3 Beras NK equals exact original line_net (150,000)
    const allCnLines = await db.credit_note_line.where('sale_line_id').equals(berasLineId).toArray()
    expect(allCnLines.reduce((acc, l) => acc + l.refund_net, 0)).toBe(150_000)

    // Outside 3-month return window -> rejected (2026-11-20 + 3 months = 2027-02-20; test 2027-02-22)
    await expect(
      createCreditNote(
        db,
        {
          source: { kind: 'LOCAL', saleId: fin.saleId },
          lines: [{ saleLineId: susuLineId, qtyReturn: '1' }],
          reasonCode: 'CUSTOMER_REQUEST',
          staffId: STAFF,
          approverId: SUP,
          refundMethod: { id: PM_CASH, code: 'CASH', name: 'Tunai', kind: 'CASH' },
        },
        { nowMs: () => Date.parse('2027-02-22T10:00:00.000Z') },
      ),
    ).rejects.toMatchObject({ code: 'OUTSIDE_RETURN_WINDOW' } satisfies Partial<CreateCreditNoteError>)

    // Cash refund without open shift -> rejected
    await closeShift(db, { countedCash: 500_000, staffId: STAFF }, { nowMs: saleNow })
    await expect(
      createCreditNote(
        db,
        {
          source: { kind: 'LOCAL', saleId: fin.saleId },
          lines: [{ saleLineId: susuLineId, qtyReturn: '1' }],
          reasonCode: 'CUSTOMER_REQUEST',
          staffId: STAFF,
          approverId: SUP,
          refundMethod: { id: PM_CASH, code: 'CASH', name: 'Tunai', kind: 'CASH' },
        },
        { nowMs: saleNow },
      ),
    ).rejects.toMatchObject({ code: 'SHIFT_REQUIRED' } satisfies Partial<CreateCreditNoteError>)

    // Non-cash refunds need an open shift too (BR-SHF-010).
    await expect(
      createCreditNote(
        db,
        {
          source: { kind: 'LOCAL', saleId: fin.saleId },
          lines: [{ saleLineId: susuLineId, qtyReturn: '1' }],
          reasonCode: 'CUSTOMER_REQUEST',
          staffId: STAFF,
          approverId: SUP,
          refundMethod: { id: PM_CASH, code: 'QRIS', name: 'QRIS', kind: 'NON_CASH' },
        },
        { nowMs: saleNow },
      ),
    ).rejects.toMatchObject({ code: 'SHIFT_REQUIRED' })
  })

  it('returns partial PPN and PB1 lines on a mixed PPN_PB1 receipt matching V-84', async () => {
    const db = await setupBase()
    const saleNow = () => Date.parse('2026-11-20T10:00:00.000Z')
    await openShift(db, { openingCash: 300_000, staffId: STAFF }, { nowMs: saleNow })

    const saleId = '0192a000-0000-7000-8000-00000000d900'
    const linePpnId = '0192a000-0000-7000-8000-00000000d901'
    const linePb1Id = '0192a000-0000-7000-8000-00000000d902'
    const qrisId = '0192a000-0000-7000-8000-00000000d903'

    await db.sale.put({
      id: saleId,
      tenant_id: T1,
      outlet_id: OUT,
      register_id: REG,
      device_id: DEV,
      shift_id: (await db.shift.toArray())[0]!.id,
      created_by: STAFF,
      created_at_device: '2026-11-20T10:00:00.000Z',
      clock_offset_ms: 0,
      occurred_at: '2026-11-20T10:00:00.000Z',
      business_date: '2026-11-20',
      invoice_no: 'OUT01-POS02-1126-000099',
      invoice_prefix: 'OUT01-POS02',
      invoice_period: '1126',
      invoice_seq: 99,
      legal_entity_id: LE,
      legal_entity_npwp: null,
      legal_entity_is_pkp: true,
      price_tax_mode: 'EXCLUSIVE',
      tax_profile: 'PPN_PB1',
      tax_rate: '0',
      ppn_rate: '11.0000',
      pb1_rate: '10.0000',
      tax_rate_id: null,
      service_charge_rate: '5.0000',
      service_charge_taxable: true,
      cash_rounding_unit: 0,
      receipt_locale: 'id-ID',
      currency: 'IDR',
      gross_total: 40_000,
      line_discount_total: 0,
      bill_discount_type: null,
      bill_discount_pct: null,
      bill_discount_input: null,
      bill_discount_total: 0,
      discount_approved_by: null,
      net_subtotal: 40_000,
      service_charge: 1_000,
      tax_base: 41_000,
      tax_amount: 4_300,
      dpp: 41_000,
      grand_total: 45_300,
      rounding: 0,
      total_due: 45_300,
      customer_name: null,
      customer_phone: null,
      status: 'PAID',
      void_reason_code: null,
      void_reason_text: null,
      voided_at: null,
      voided_by: null,
      void_approved_by: null,
      bill_id: null,
      bill_ref: null,
      catalog_cursor: 1,
      outlet_timezone: 'Asia/Jakarta',
      sync_status: 'SYNCED',
      synced_at: null,
      server_result: null,
      print_state: 'DONE',
    })
    await db.sale_line.bulkPut([
      {
        id: linePpnId,
        sale_id: saleId,
        line_no: 1,
        line_kind: 'ITEM',
        product_id: '0192a000-0000-7000-8000-00000000d910',
        sku_id: '0192a000-0000-7000-8000-00000000d911',
        uom_id: UOM_PCS,
        sku_code: 'TUM-1',
        item_name: 'Tumbler',
        uom_code: 'pcs',
        qty: '2',
        conversion_factor: '1',
        qty_base: '2',
        unit_price: 10_000,
        price_source: 'OUTLET',
        is_open_price: false,
        taxable: true,
        tax_code: 'PPN',
        discount_type: null,
        discount_pct: null,
        discount_input: null,
        discount_approved_by: null,
        line_gross: 20_000,
        line_discount: 0,
        line_net: 20_000,
        bill_discount_alloc: 0,
        service_alloc: 0,
        tax_alloc: 2_200,
        note: null,
        source_bill_item_id: null,
        modifiers: [],
      },
      {
        id: linePb1Id,
        sale_id: saleId,
        line_no: 2,
        line_kind: 'ITEM',
        product_id: '0192a000-0000-7000-8000-00000000d920',
        sku_id: '0192a000-0000-7000-8000-00000000d921',
        uom_id: UOM_PCS,
        sku_code: 'NAS-1',
        item_name: 'Nasi Goreng',
        uom_code: 'pcs',
        qty: '2',
        conversion_factor: '1',
        qty_base: '2',
        unit_price: 10_000,
        price_source: 'OUTLET',
        is_open_price: false,
        taxable: true,
        tax_code: 'PB1',
        discount_type: null,
        discount_pct: null,
        discount_input: null,
        discount_approved_by: null,
        line_gross: 20_000,
        line_discount: 0,
        line_net: 20_000,
        bill_discount_alloc: 0,
        service_alloc: 1_000,
        tax_alloc: 2_100,
        note: null,
        source_bill_item_id: null,
        modifiers: [],
      },
    ])

    const nk1 = await createCreditNote(
      db,
      {
        source: { kind: 'LOCAL', saleId },
        lines: [
          { saleLineId: linePpnId, qtyReturn: '1', disposition: 'KEMBALI_STOK' },
          { saleLineId: linePb1Id, qtyReturn: '1', disposition: 'BUANG' },
        ],
        reasonCode: 'CUSTOMER_REQUEST',
        staffId: STAFF,
        approverId: SUP,
        refundMethod: { id: qrisId, code: 'QRIS', name: 'QRIS', kind: 'NON_CASH' },
      },
      { nowMs: saleNow },
    )

    expect(nk1.lines[0]!.refund_net).toBe(10_000)
    expect(nk1.lines[0]!.refund_service).toBe(0)
    expect(nk1.lines[0]!.refund_tax).toBe(1_100)
    expect(nk1.lines[1]!.refund_net).toBe(10_000)
    expect(nk1.lines[1]!.refund_service).toBe(500)
    expect(nk1.lines[1]!.refund_tax).toBe(1_050)
    expect(nk1.creditNote.net_total).toBe(20_000)
    expect(nk1.creditNote.service_total).toBe(500)
    expect(nk1.creditNote.tax_total).toBe(2_150)
    expect(nk1.creditNote.refund_gross).toBe(22_650)

    const nk2 = await createCreditNote(
      db,
      {
        source: { kind: 'LOCAL', saleId },
        lines: [{ saleLineId: linePpnId, qtyReturn: '1', disposition: 'KEMBALI_STOK' }],
        reasonCode: 'CUSTOMER_REQUEST',
        staffId: STAFF,
        approverId: SUP,
        refundMethod: { id: qrisId, code: 'QRIS', name: 'QRIS', kind: 'NON_CASH' },
      },
      { nowMs: saleNow },
    )
    expect(nk2.lines[0]!.is_final_return).toBe(true)
    expect(nk2.lines[0]!.refund_tax).toBe(1_100)
  })

  it('does not count a synced local return twice on a remote invoice (BR-RTR-006)', async () => {
    const db = await setupBase()
    const saleNow = () => Date.parse('2026-11-20T10:00:00.000Z')
    await openShift(db, { openingCash: 300_000, staffId: STAFF }, { nowMs: saleNow })
    const lineId = '0192a000-0000-7000-8000-00000000e901'
    const cnId = '0192a000-0000-7000-8000-00000000e902'

    // First return: already on the server, so it is part of returned_so_far as well.
    await db.credit_note.put({ id: cnId, sync_status: 'SYNCED' } as CreditNoteRecord)
    await db.credit_note_line.put({
      id: '0192a000-0000-7000-8000-00000000e903',
      credit_note_id: cnId,
      sale_line_id: lineId,
      qty_returned: '1',
      refund_net: 10_000,
      refund_service: 0,
      refund_tax: 0,
    } as CreditNoteLineRecord)

    const nk = await createCreditNote(
      db,
      {
        source: {
          kind: 'REMOTE',
          invoice: {
            sale: {
              id: '0192a000-0000-7000-8000-00000000e904',
              outlet_id: OUT,
              register_id: REG,
              invoice_no: 'OUT01-POS01-1126-000001',
              business_date: '2026-11-20',
              status: 'PAID',
              price_tax_mode: 'EXCLUSIVE',
              cash_rounding_unit: 100,
              receipt_locale: 'id-ID',
              grand_total: 20_000,
              payments: [],
              credit_note_ids: [cnId],
            },
            lines: [
              {
                id: lineId,
                line_no: 1,
                line_kind: 'ITEM',
                sku_id: null,
                uom_id: UOM_PCS,
                item_name: 'Tumbler',
                uom_code: 'pcs',
                qty: '2',
                conversion_factor: '1',
                unit_price: 10_000,
                line_net: 20_000,
                bill_discount_alloc: 0,
                service_alloc: 0,
                tax_alloc: 0,
                disposition_default: 'KEMBALI_STOK',
                returned_so_far: { qty: '1', net: 10_000, sc: 0, tax: 0 },
              },
            ],
          },
        },
        lines: [{ saleLineId: lineId, qtyReturn: '1' }],
        reasonCode: 'CUSTOMER_REQUEST',
        staffId: STAFF,
        approverId: SUP,
        refundMethod: { id: PM_CASH, code: 'CASH', name: 'Tunai', kind: 'CASH' },
      },
      { nowMs: saleNow },
    )

    expect(nk.totalRefund).toBe(10_000)
    expect(nk.lines[0]!.is_final_return).toBe(true)
    // The printed note must not fall back to the sale line id for a remote invoice.
    expect(nk.lines[0]!.item_name).toBe('Tumbler')
    expect(nk.lines[0]!.uom_code).toBe('pcs')
    const stored = await db.outbox_command.toArray()
    const cmd = stored.find((c) => c.type === 'FinalizeCreditNote')
    expect((cmd!.payload as { lines: object[] }).lines[0]).not.toHaveProperty('item_name')
  })

  it('counts a return saved after the invoice was read, e.g. from another tab (BR-RTR-009)', async () => {
    const db = await setupBase()
    const saleNow = () => Date.parse('2026-11-20T10:00:00.000Z')
    await openShift(db, { openingCash: 300_000, staffId: STAFF }, { nowMs: saleNow })
    const lineId = '0192a000-0000-7000-8000-00000000f901'
    const qrisId = '0192a000-0000-7000-8000-00000000f902'

    // What the screen holds: nothing returned yet, 2 pcs paid with QRIS.
    const invoice = {
      sale: {
        id: '0192a000-0000-7000-8000-00000000f904',
        outlet_id: OUT,
        register_id: REG,
        invoice_no: 'OUT01-POS01-1126-000002',
        business_date: '2026-11-20',
        status: 'PAID' as const,
        price_tax_mode: 'EXCLUSIVE' as const,
        cash_rounding_unit: 100 as const,
        receipt_locale: 'id-ID' as const,
        grand_total: 20_000,
        payments: [
          {
            seq: 1,
            method_id: qrisId,
            method_code: 'QRIS',
            method_name: 'QRIS',
            method_kind: 'NON_CASH' as const,
            amount_applied: 20_000,
          },
        ],
        credit_note_ids: [],
        tax_profile: 'PPN_PB1' as const,
        tax_rate: '0',
        ppn_rate: '11',
        pb1_rate: '10',
      },
      lines: [
        {
          id: lineId,
          line_no: 1,
          line_kind: 'ITEM' as const,
          sku_id: null,
          uom_id: UOM_PCS,
          item_name: 'Tumbler',
          uom_code: 'pcs',
          qty: '2',
          conversion_factor: '1',
          unit_price: 10_000,
          line_net: 20_000,
          bill_discount_alloc: 0,
          service_alloc: 0,
          tax_alloc: 0,
          disposition_default: 'KEMBALI_STOK' as const,
          tax_code: 'PB1' as const,
          returned_so_far: { qty: '0', net: 0, sc: 0, tax: 0 },
        },
      ],
    }

    // Saved by another tab afterwards: 1 pcs back, 15,000 of it to QRIS.
    const cnId = '0192a000-0000-7000-8000-00000000f905'
    await db.credit_note.put({ id: cnId, sync_status: 'PENDING' } as CreditNoteRecord)
    await db.credit_note_line.put({
      id: '0192a000-0000-7000-8000-00000000f906',
      credit_note_id: cnId,
      sale_line_id: lineId,
      qty_returned: '1',
      refund_net: 10_000,
      refund_service: 0,
      refund_tax: 0,
    } as CreditNoteLineRecord)
    await db.credit_note_refund.put({
      id: '0192a000-0000-7000-8000-00000000f907',
      credit_note_id: cnId,
      method_id: qrisId,
      method_kind: 'NON_CASH',
      amount_applied: 15_000,
    } as CreditNoteRefundRecord)

    const request = (qtyReturn: string) =>
      createCreditNote(
        db,
        {
          source: { kind: 'REMOTE', invoice },
          lines: [{ saleLineId: lineId, qtyReturn }],
          reasonCode: 'CUSTOMER_REQUEST',
          staffId: STAFF,
          approverId: SUP,
          refundMethod: { id: PM_CASH, code: 'CASH', name: 'Tunai', kind: 'CASH' },
          toOriginalMethod: true,
        },
        { nowMs: saleNow },
      )

    await expect(request('2')).rejects.toMatchObject({ code: 'EXCEEDS_REMAINING_QTY' })

    const nk = await request('1')
    expect(nk.lines[0]!.is_final_return).toBe(true)
    // Kept locally so a reprint can split PB1/PPN without the original invoice.
    expect(nk.lines[0]).toMatchObject({ line_kind: 'ITEM', tax_code: 'PB1' })
    expect(nk.creditNote.original_tax).toMatchObject({ tax_profile: 'PPN_PB1', pb1_rate: '10' })
    expect(nk.refunds.map((r) => [r.method_kind, r.amount_applied])).toEqual([
      ['NON_CASH', 5_000],
      ['CASH', 5_000],
    ])

    // Voided by another tab after the invoice was read.
    await db.sale.put({ id: invoice.sale.id, status: 'VOID' } as SaleRecord)
    await expect(request('1')).rejects.toMatchObject({ code: 'INVOICE_VOIDED' })
  })
})
