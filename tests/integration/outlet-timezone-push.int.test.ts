import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { FinalizeSalePayloadV2 } from '~/lib/contracts'
import { formatInvoiceNo, invoicePeriod, parseQty, toMoney } from '~/lib/kernel'
import { calcAndSettle, type PaymentInput, type SaleCalcInput } from '~/lib/sales-calc'
import type { BillEventEnvelopeV2 } from '~/modules/fnb/shared'
import { updateOutlet } from '~/modules/identity/public'
import { forceCloseShift } from '~/modules/shift/public'
import { processPush } from '~/modules/sync/public'
import { resetLimitersForTests } from '~/server/auth/rate-limit/limiters'
import { __resetPushLimitsForTests } from '~/server/auth/rate-limit/push-limits'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools, withTenant } from '~/server/db'
import { resetEnvForTests } from '~/server/env'
import { newTestId, setupFnbTenant } from './helpers/fnb'

describe('outlet_timezone snapshot on push commands (BR-TIM-007 / D06 / D11)', () => {
  beforeEach(() => {
    resetEnvForTests()
    resetLimitersForTests()
    __resetPushLimitsForTests()
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    await closePools()
  })

  it('fills from current outlet timezone when omitted and preserves explicit payload outlet_timezone', async () => {
    const f = await setupFnbTenant('tz-push')

    // Close initial shift so updateOutlet is allowed, then switch outlet A timezone to Asia/Makassar
    await forceCloseShift(f.actor, {
      shiftId: f.cashierShiftId,
      countedCash: 200_000,
      reasonText: 'End shift before switching outlet timezone',
    })
    await updateOutlet(f.actor, { id: f.outletA, timezone: 'Asia/Makassar' })

    // 1. OpenShift without outlet_timezone -> falls back to Asia/Makassar
    const newShiftId = newTestId()
    const shiftPush = await processPush(
      f.cashierDev,
      {
        sent_at_device: '2026-11-20T10:00:00.000Z',
        clock_offset_ms: 0,
        commands: [
          {
            id: newTestId(),
            type: 'OpenShift',
            schema_version: 2,
            device_seq: 1,
            created_at_device: '2026-11-20T10:00:00.000Z',
            depends_on: [],
            payload: {
              shift: {
                id: newShiftId,
                created_by: f.appUserId,
                created_at_device: '2026-11-20T10:00:00.000Z',
                clock_offset_ms: 0,
                occurred_at: '2026-11-20T10:00:00.000Z',
                business_date: '2026-11-20',
                opening_cash: 150_000,
              },
            },
          },
        ],
      },
      { schemaVersion: 2, appVersion: 'v1.6.0', syncProtocol: 1, requestRef: `req-${newTestId()}` },
    )
    expect(shiftPush.results[0]!.outcome).toBe('ACK')

    // Helper to build FinalizeSale v2 payload
    const makeSalePayload = (seq: number, explicitTz?: 'Asia/Jakarta' | 'Asia/Makassar' | 'Asia/Jayapura') => {
      const occurredAt = '2026-11-20T10:00:00.000Z'
      const bDate = '2026-11-20'
      const period = invoicePeriod(bDate)
      const calcInput: SaleCalcInput = {
        config: {
          priceTaxMode: 'EXCLUSIVE',
          taxProfile: 'NONE',
          taxRate: '0',
          serviceChargeEnabled: false,
          serviceChargeRate: '0',
          serviceChargeTaxable: true,
        },
        billDiscount: undefined,
        lines: [
          {
            lineNo: 1,
            skuId: f.menuSkuId,
            uomId: f.pcsUomId,
            unitPrice: toMoney(25_000),
            qty: parseQty('1'),
            taxable: false,
            discount: undefined,
          },
        ],
      }
      const payments: PaymentInput[] = [
        { methodCode: 'CASH', kind: 'CASH', amount: toMoney(25_000), reference: null },
      ]
      const { calc, settlement } = calcAndSettle(calcInput, payments, 100)
      const saleId = newTestId()
      return {
        saleId,
        payload: {
          sale: {
            id: saleId,
            shift_id: newShiftId,
            created_by: f.appUserId,
            created_at_device: occurredAt,
            clock_offset_ms: 0,
            occurred_at: occurredAt,
            business_date: bDate,
            ...(explicitTz ? { outlet_timezone: explicitTz } : {}),
            invoice_no: formatInvoiceNo({ prefix: 'CAS1', kind: 'INVOICE', period, seq }),
            invoice_prefix: 'CAS1',
            invoice_period: period,
            invoice_seq: seq,
            legal_entity_id: f.legalEntityId,
            legal_entity_npwp: null,
            legal_entity_is_pkp: false,
            price_tax_mode: 'EXCLUSIVE' as const,
            tax_profile: 'NONE' as const,
            tax_rate: '0',
            tax_rate_id: null,
            service_charge_rate: '0',
            service_charge_taxable: true,
            cash_rounding_unit: 100,
            receipt_locale: 'id-ID' as const,
            currency: 'IDR' as const,
            gross_total: calc.grossTotal,
            line_discount_total: calc.lineDiscountTotal,
            bill_discount_type: null,
            bill_discount_pct: null,
            bill_discount_input: null,
            bill_discount_total: calc.billDiscountTotal,
            discount_approved_by: null,
            net_subtotal: calc.netSubtotal,
            service_charge: calc.serviceCharge,
            tax_base: calc.taxBase,
            tax_amount: calc.taxAmount,
            dpp: calc.dpp,
            grand_total: calc.grandTotal,
            rounding: settlement.rounding,
            customer_name: null,
            customer_phone: null,
            catalog_cursor: 1,
            bill_id: null,
            bill_ref: null,
          },
          lines: [
            {
              id: newTestId(),
              line_no: 1,
              line_kind: 'ITEM' as const,
              product_id: f.menuProductId,
              sku_id: f.menuSkuId,
              uom_id: f.pcsUomId,
              sku_code: 'M1',
              item_name: 'Nasi Goreng',
              uom_code: 'PCS',
              qty: '1',
              conversion_factor: '1.0000',
              qty_base: '1',
              unit_price: toMoney(25_000),
              price_source: 'OUTLET' as const,
              is_open_price: false,
              taxable: false,
              product_type: 'MENU_FNB' as const,
              track_stock: false,
              discount_type: null,
              discount_pct: null,
              discount_input: null,
              discount_approved_by: null,
              line_gross: calc.lines[0]!.lineGross,
              line_discount: calc.lines[0]!.lineDiscount,
              line_net: calc.lines[0]!.lineNet,
              bill_discount_alloc: calc.lines[0]!.billDiscountAlloc,
              service_alloc: calc.lines[0]!.serviceAlloc,
              tax_alloc: calc.lines[0]!.taxAlloc,
              note: null,
              source_bill_item_id: null,
              modifiers: [],
            },
          ],
          payments: [
            {
              id: newTestId(),
              seq: 1,
              method_id: f.cashMethodId,
              method_code: 'CASH',
              method_name: 'Tunai',
              method_kind: 'CASH' as const,
              cash_tendered: toMoney(25_000),
              amount_applied: toMoney(25_000),
              change_given: 0,
              is_rounding_settler: false,
              reference: null,
            },
          ],
        },
      }
    }

    const s1 = makeSalePayload(1)
    const s2 = makeSalePayload(2, 'Asia/Jayapura')
    FinalizeSalePayloadV2.parse(s1.payload)
    FinalizeSalePayloadV2.parse(s2.payload)

    // 2. FinalizeSale without outlet_timezone -> Asia/Makassar; with Asia/Jayapura -> Asia/Jayapura
    const salePush = await processPush(
      f.cashierDev,
      {
        sent_at_device: '2026-11-20T10:01:00.000Z',
        clock_offset_ms: 0,
        commands: [
          {
            id: newTestId(),
            type: 'FinalizeSale',
            schema_version: 2,
            device_seq: 2,
            created_at_device: '2026-11-20T10:01:00.000Z',
            depends_on: [],
            payload: s1.payload,
          },
          {
            id: newTestId(),
            type: 'FinalizeSale',
            schema_version: 2,
            device_seq: 3,
            created_at_device: '2026-11-20T10:02:00.000Z',
            depends_on: [],
            payload: s2.payload,
          },
        ],
      },
      { schemaVersion: 2, appVersion: 'v1.6.0', syncProtocol: 1, requestRef: `req-${newTestId()}` },
    )
    expect(salePush.results).toEqual([
      expect.objectContaining({ outcome: 'ACK' }),
      expect.objectContaining({ outcome: 'ACK' }),
    ])

    // 3. BILL_OPENED with explicit Asia/Jayapura
    const billId = newTestId()
    const ev1: BillEventEnvelopeV2 = {
      id: newTestId(),
      bill_id: billId,
      bill_seq: 1,
      device_id: f.waiterDev.deviceId,
      register_id: f.waiterRegId,
      device_seq: 1,
      staff_id: f.appUserId,
      event_type: 'BILL_OPENED',
      payload: { table_id: f.tableA1Id, bill_ref: 'M01-0001', outlet_timezone: 'Asia/Jayapura' },
      created_at_device: '2026-11-20T10:02:00.000Z',
      clock_offset_ms: 0,
      occurred_at: '2026-11-20T10:02:00.000Z',
      business_date: '2026-11-20',
      schema_version: 2,
    }
    const billPush = await processPush(
      f.waiterDev,
      {
        sent_at_device: '2026-11-20T10:02:00.000Z',
        clock_offset_ms: 0,
        commands: [
          {
            id: newTestId(),
            type: 'AppendBillEvents',
            schema_version: 2,
            device_seq: 1,
            created_at_device: '2026-11-20T10:02:00.000Z',
            depends_on: [],
            payload: { bill_id: billId, events: [ev1] },
          },
        ],
      },
      { schemaVersion: 2, appVersion: 'v1.6.0', syncProtocol: 1, requestRef: `req-${newTestId()}` },
    )
    expect(billPush.results[0]!.outcome).toBe('ACK')

    await withTenant(f.tenantId, async (tx) => {
      const s1Row = await tx.execute<{ outlet_timezone: string }>(
        sql`SELECT outlet_timezone FROM sale WHERE id = ${s1.saleId}::uuid`,
      )
      const s2Row = await tx.execute<{ outlet_timezone: string }>(
        sql`SELECT outlet_timezone FROM sale WHERE id = ${s2.saleId}::uuid`,
      )
      const bRow = await tx.execute<{ outlet_timezone: string }>(
        sql`SELECT outlet_timezone FROM bill WHERE id = ${billId}::uuid`,
      )
      const shRow = await tx.execute<{ outlet_timezone: string }>(
        sql`SELECT outlet_timezone FROM cash_cashier WHERE id = ${newShiftId}::uuid`,
      )

      expect(s1Row.rows[0]?.outlet_timezone).toBe('Asia/Makassar')
      expect(s2Row.rows[0]?.outlet_timezone).toBe('Asia/Jayapura')
      expect(bRow.rows[0]?.outlet_timezone).toBe('Asia/Jayapura')
      expect(shRow.rows[0]?.outlet_timezone).toBe('Asia/Makassar')
    })
  })
})
