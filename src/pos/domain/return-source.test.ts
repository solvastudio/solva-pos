import { describe, expect, it } from 'vitest'
import type { InvoiceLookupResponse } from '~/lib/contracts/invoice-lookup'
import { toMoney } from '~/lib/kernel'
import type { SaleLineRecord, SaleRecord } from '~/pos/db/types'
import {
  defaultDispositionFor,
  normalizeLocalSale,
  normalizeRemoteInvoice,
} from './return-source'

function baseSale(): SaleRecord {
  return {
    id: 'sale-1',
    tenant_id: 't1',
    outlet_id: 'out1',
    register_id: 'reg1',
    device_id: 'dev1',
    shift_id: 'shift1',
    status: 'PAID',
    created_by: 'u1',
    created_at_device: '2026-11-20T10:00:00.000Z',
    clock_offset_ms: 0,
    occurred_at: '2026-11-20T10:00:00.000Z',
    business_date: '2026-11-20',
    invoice_no: 'OUT01-POS01-1126-000001',
    invoice_prefix: 'OUT01-POS01',
    invoice_period: '1126',
    invoice_seq: 1,
    legal_entity_id: 'le1',
    legal_entity_npwp: null,
    legal_entity_is_pkp: false,
    price_tax_mode: 'EXCLUSIVE',
    tax_profile: 'NONE',
    tax_rate: '0',
    tax_rate_id: null,
    service_charge_rate: '0',
    service_charge_taxable: true,
    cash_rounding_unit: 100,
    receipt_locale: 'id-ID',
    currency: 'IDR',
    gross_total: 20000,
    line_discount_total: 0,
    bill_discount_type: null,
    bill_discount_pct: null,
    bill_discount_input: null,
    bill_discount_total: 0,
    discount_approved_by: null,
    net_subtotal: 20000,
    service_charge: 0,
    tax_base: 20000,
    tax_amount: 0,
    dpp: 20000,
    grand_total: 20000,
    rounding: 0,
    total_due: 20000,
    customer_name: null,
    customer_phone: null,
    catalog_cursor: 1,
    bill_id: null,
    bill_ref: null,
    sync_status: 'SYNCED',
    synced_at: null,
    server_result: null,
    print_state: 'DONE',
  }
}

function baseLine(over: Partial<SaleLineRecord>): SaleLineRecord {
  return {
    id: 'sl-1',
    sale_id: 'sale-1',
    line_no: 1,
    line_kind: 'ITEM',
    product_id: 'p1',
    sku_id: 'sku-1',
    uom_id: 'uom-1',
    sku_code: 'SKU-1',
    item_name: 'Item',
    uom_code: 'pcs',
    qty: '1',
    conversion_factor: '1',
    qty_base: '1',
    unit_price: toMoney(20000),
    price_source: 'OUTLET',
    is_open_price: false,
    taxable: true,
    discount_type: null,
    discount_pct: null,
    discount_input: null,
    discount_approved_by: null,
    line_gross: toMoney(20000),
    line_discount: toMoney(0),
    line_net: toMoney(20000),
    bill_discount_alloc: toMoney(0),
    service_alloc: toMoney(0),
    tax_alloc: toMoney(0),
    note: null,
    source_bill_item_id: null,
    modifiers: [],
    ...over,
  }
}

describe('pos/domain/return-source', () => {
  it('V-52: maps product type snapshots to default return dispositions', () => {
    expect(defaultDispositionFor('MENU_FNB')).toBe('BUANG')
    expect(defaultDispositionFor('RETAIL')).toBe('KEMBALI_STOK')
    expect(defaultDispositionFor(null)).toBe('KEMBALI_STOK')
    expect(defaultDispositionFor(undefined)).toBe('KEMBALI_STOK')
  })

  it('prefers the line snapshot over fallback SKU types and forwards remote disposition_default', () => {
    const fallback = new Map([
      ['sku-1', 'RETAIL'],
      ['sku-2', 'MENU_FNB'],
    ])
    const local = normalizeLocalSale(
      {
        sale: baseSale(),
        lines: [
          baseLine({ id: 'l-snap', sku_id: 'sku-1', product_type: 'MENU_FNB', track_stock: false }),
          baseLine({ id: 'l-legacy', line_no: 2, sku_id: 'sku-2' }),
        ],
        payments: [],
      },
      new Map(),
      fallback,
    )
    expect(local.lines[0]?.defaultDisposition).toBe('BUANG')
    expect(local.lines[1]?.defaultDisposition).toBe('BUANG')

    const remote: InvoiceLookupResponse = {
      sale: {
        id: 'sale-1',
        outlet_id: 'out1',
        register_id: 'reg1',
        invoice_no: 'OUT01-POS01-1126-000001',
        business_date: '2026-11-20',
        status: 'PAID',
        price_tax_mode: 'EXCLUSIVE',
        cash_rounding_unit: 100,
        receipt_locale: 'id-ID',
        grand_total: toMoney(20000),
        payments: [],
      },
      lines: [
        {
          id: 'rl-1',
          line_no: 1,
          line_kind: 'ITEM',
          sku_id: 'sku-1',
          uom_id: 'uom-1',
          item_name: 'Nasi Goreng',
          uom_code: 'pcs',
          qty: '1',
          conversion_factor: '1',
          unit_price: toMoney(20000),
          line_net: toMoney(20000),
          bill_discount_alloc: toMoney(0),
          service_alloc: toMoney(0),
          tax_alloc: toMoney(0),
          disposition_default: 'BUANG',
          returned_so_far: { qty: '0', net: toMoney(0), sc: toMoney(0), tax: toMoney(0) },
        },
      ],
    }
    expect(normalizeRemoteInvoice(remote).lines[0]?.defaultDisposition).toBe('BUANG')
  })
})
