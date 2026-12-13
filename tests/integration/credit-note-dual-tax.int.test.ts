import { webcrypto } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createIdGenerator, formatInvoiceNo, invoicePeriod, parseQty, toMoney } from '~/lib/kernel'
import { calcAndSettle, calcCreditNote, type SaleCalcInput } from '~/lib/sales-calc'
import {
  __clearDeviceAuthCacheForTests,
  __clearTenantCacheForTests,
  createLegalEntity,
  createOutlet,
  createPairingCode,
  createRegister,
  createTenant,
  enrollDevice,
  getTenantAuthMetadataBySlug,
  redeemInvite,
  type IdentityAuthActor,
} from '~/modules/identity/public'
import { PERMISSION_CODES } from '~/modules/identity/shared'
import { processPush, type SyncDeviceIdentity } from '~/modules/sync/public'
import { resetLimitersForTests } from '~/server/auth/rate-limit/limiters'
import { __resetPushLimitsForTests } from '~/server/auth/rate-limit/push-limits'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools, withTenant } from '~/server/db'
import { resetEnvForTests } from '~/server/env'
import { masterTx } from './helpers/master'
import { uniqueSlug } from './helpers/tenants'

const idGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})

const testOp = { platformUserId: idGen.newId(), email: 'op-cn-dual@example.test' }

async function setupDualCnEnv(slug: string) {
  const email = `owner-${slug}@example.test`
  const created = await createTenant(testOp, {
    name: `CNDual ${slug}`,
    slug,
    ownerEmail: email,
    ownerDisplayName: 'Owner',
  })
  const meta = await getTenantAuthMetadataBySlug(slug)
  await redeemInvite({
    tenantId: created.tenantId,
    tenantSlug: slug,
    authOrgId: meta!.authOrgId,
    email,
    code: created.ownerInvite.code,
    password: 'OwnerPassword123!',
  })
  const actor: IdentityAuthActor = {
    tenantId: created.tenantId,
    tenantSlug: slug,
    authOrgId: meta!.authOrgId,
    appUserId: created.ownerInvite.appUserId,
    permissions: new Set(PERMISSION_CODES),
    outletIds: null,
    roleCodes: ['OWNER'],
  }
  const le = await createLegalEntity(actor, { name: 'PT CN Dual', isPkp: true, npwp: '012345678901234' })
  const outlet = await createOutlet(actor, {
    legalEntityId: le.id,
    code: 'OUT01',
    name: 'Outlet 01',
    timezone: 'Asia/Jakarta',
    dayCutoffTime: '00:00',
    priceTaxMode: 'EXCLUSIVE',
  })
  const reg = await createRegister(actor, {
    outletId: outlet.id,
    code: 'POS01',
    name: 'POS 1',
    registerType: 'CASHIER',
    invoicePrefix: 'OUT01-POS01',
  })
  const p = await createPairingCode(actor, reg.id)
  const dev = await enrollDevice({ slug, code: p.code, device_name: 'Dev1' }, '10.9.0.10', { minDelayMs: 0 })

  const seeded = await masterTx(created.tenantId, async (c, v) => {
    await c.query(`UPDATE outlet SET tax_profile = 'PPN_PB1', version = $1 WHERE id = $2`, [v, outlet.id])
    await c.query(
      `INSERT INTO tax_rate_history (tenant_id, version, outlet_id, tax_code, rate, effective_from)
       VALUES ($1, $2, $3, 'PPN', 11.0000, '2026-01-01'),
              ($1, $2, $3, 'PB1', 10.0000, '2026-01-01')`,
      [created.tenantId, v, outlet.id],
    )
    const supId = (
      await c.query<{ id: string }>(
        `INSERT INTO app_user (tenant_id, version, display_name) VALUES ($1, $2, 'Sup CN') RETURNING id`,
        [created.tenantId, v],
      )
    ).rows[0]!.id
    const catPb1 = (
      await c.query<{ id: string }>(
        `INSERT INTO category (tenant_id, version, name, tax_code) VALUES ($1, $2, 'Makanan', 'PB1') RETURNING id`,
        [created.tenantId, v],
      )
    ).rows[0]!.id
    const catPpn = (
      await c.query<{ id: string }>(
        `INSERT INTO category (tenant_id, version, name, tax_code) VALUES ($1, $2, 'Merch', 'PPN') RETURNING id`,
        [created.tenantId, v],
      )
    ).rows[0]!.id
    const pcsId = (
      await c.query<{ id: string }>(
        `INSERT INTO uom (tenant_id, version, code, name) VALUES ($1, $2, 'pcs', 'Pcs') RETURNING id`,
        [created.tenantId, v],
      )
    ).rows[0]!.id

    const pPb1Id = (
      await c.query<{ id: string }>(
        `INSERT INTO product (tenant_id, version, category_id, code, name, base_uom_id) VALUES ($1, $2, $3, 'NASGOR', 'Nasi Goreng', $4) RETURNING id`,
        [created.tenantId, v, catPb1, pcsId],
      )
    ).rows[0]!.id
    const sPb1Id = (
      await c.query<{ id: string }>(
        `INSERT INTO sku (tenant_id, version, product_id, sku_code, is_default) VALUES ($1, $2, $3, 'NASGOR-1', true) RETURNING id`,
        [created.tenantId, v, pPb1Id],
      )
    ).rows[0]!.id

    const pPpnId = (
      await c.query<{ id: string }>(
        `INSERT INTO product (tenant_id, version, category_id, code, name, base_uom_id) VALUES ($1, $2, $3, 'TUMBLER', 'Tumbler', $4) RETURNING id`,
        [created.tenantId, v, catPpn, pcsId],
      )
    ).rows[0]!.id
    const sPpnId = (
      await c.query<{ id: string }>(
        `INSERT INTO sku (tenant_id, version, product_id, sku_code, is_default) VALUES ($1, $2, $3, 'TUMBLER-1', true) RETURNING id`,
        [created.tenantId, v, pPpnId],
      )
    ).rows[0]!.id

    const cashRow = await c.query<{ id: string }>(
      `SELECT id FROM payment_method WHERE tenant_id = $1 AND code = 'CASH' AND deleted_at IS NULL LIMIT 1`,
      [created.tenantId],
    )
    const cashMethodId = cashRow.rows[0]!.id
    const qrisId = (
      await c.query<{ id: string }>(
        `INSERT INTO payment_method (tenant_id, version, code, name, kind) VALUES ($1, $2, 'QRIS', 'QRIS', 'NON_CASH') RETURNING id`,
        [created.tenantId, v],
      )
    ).rows[0]!.id

    const shiftId = idGen.newId()
    const shiftCmdId = idGen.newId()
    await c.query(
      `INSERT INTO idempotency_command (command_id, tenant_id, device_id, register_id, outlet_id, command_type, schema_version, device_seq, payload_hash, status, result)
       VALUES ($1, $2, $3, $4, $5, 'OpenShift', 1, 0, repeat('a', 64), 'ACKED', '{}'::jsonb)`,
      [shiftCmdId, created.tenantId, dev.device_id, reg.id, outlet.id],
    )
    await c.query(
      `INSERT INTO cash_cashier (id, tenant_id, outlet_id, register_id, device_id, created_by, created_at_device, clock_offset_ms, occurred_at, business_date, command_id, schema_version, opening_cash)
       VALUES ($1, $2, $3, $4, $5, $6, now(), 0, now(), '2026-11-20', $7, 1, 300000)`,
      [shiftId, created.tenantId, outlet.id, reg.id, dev.device_id, actor.appUserId, shiftCmdId],
    )

    return {
      supId,
      pcsId,
      pPb1Id,
      sPb1Id,
      pPpnId,
      sPpnId,
      cashMethodId,
      qrisId,
      shiftId,
      version: v,
    }
  })

  const syncDevice: SyncDeviceIdentity = {
    tenantId: created.tenantId,
    deviceId: dev.device_id,
    registerId: reg.id,
    outletId: outlet.id,
    registerType: 'CASHIER',
  }

  return { tenantId: created.tenantId, actor, le, outlet, reg, syncDevice, ...seeded }
}

describe('FinalizeCreditNote PPN_PB1 dual-tax integration', () => {
  beforeEach(() => {
    resetEnvForTests()
    __clearTenantCacheForTests()
    __clearDeviceAuthCacheForTests()
    resetLimitersForTests()
    __resetPushLimitsForTests()
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    await closePools()
  })

  it('persists partial ITEM credit note and SHARE PB1 credit note on PPN_PB1 sales', async () => {
    const env = await setupDualCnEnv(uniqueSlug('cn-dual'))
    const shiftId = env.shiftId
    const saleId = idGen.newId()
    const linePb1Id = idGen.newId()
    const linePpnId = idGen.newId()
    const bd = '2026-11-20'
    const period = invoicePeriod(bd)

    const calcInput: SaleCalcInput = {
      lines: [
        { lineNo: 1, skuId: env.sPb1Id, uomId: env.pcsId, qty: parseQty('2'), unitPrice: toMoney(10_000), taxable: true, taxCode: 'PB1' },
        { lineNo: 2, skuId: env.sPpnId, uomId: env.pcsId, qty: parseQty('2'), unitPrice: toMoney(10_000), taxable: true, taxCode: 'PPN' },
      ],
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
    }
    const { calc, settlement } = calcAndSettle(
      calcInput,
      [{ kind: 'NON_CASH', methodCode: 'QRIS', amount: toMoney(45_300) }],
      0,
    )

    const rSetup = await processPush(
      env.syncDevice,
      {
        sent_at_device: '2026-11-20T09:00:00.000Z',
        clock_offset_ms: 0,
        commands: [
          {
            id: saleId,
            type: 'FinalizeSale',
            schema_version: 2,
            device_seq: 1,
            depends_on: [],
            created_at_device: '2026-11-20T09:00:00.000Z',
            payload: {
              sale: {
                id: saleId,
                shift_id: shiftId,
                created_by: env.actor.appUserId,
                created_at_device: '2026-11-20T09:00:00.000Z',
                clock_offset_ms: 0,
                occurred_at: '2026-11-20T09:00:00.000Z',
                business_date: bd,
                invoice_no: formatInvoiceNo({ prefix: 'OUT01-POS01', kind: 'INVOICE', period, seq: 1 }),
                invoice_prefix: 'OUT01-POS01',
                invoice_period: period,
                invoice_seq: 1,
                legal_entity_id: env.le.id,
                legal_entity_npwp: env.le.npwp,
                legal_entity_is_pkp: env.le.isPkp,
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
                gross_total: calc.grossTotal,
                line_discount_total: 0,
                bill_discount_type: null,
                bill_discount_pct: null,
                bill_discount_input: null,
                bill_discount_total: 0,
                discount_approved_by: null,
                net_subtotal: calc.netSubtotal,
                service_charge: calc.serviceCharge,
                tax_base: calc.taxBase,
                tax_amount: calc.taxAmount,
                dpp: calc.dpp,
                grand_total: calc.grandTotal,
                rounding: 0,
                customer_name: null,
                customer_phone: null,
                catalog_cursor: env.version,
                bill_id: null,
                bill_ref: null,
                outlet_timezone: 'Asia/Jakarta',
              },
              lines: [
                {
                  id: linePb1Id,
                  line_no: 1,
                  line_kind: 'ITEM',
                  product_id: env.pPb1Id,
                  sku_id: env.sPb1Id,
                  uom_id: env.pcsId,
                  sku_code: 'NASGOR-1',
                  item_name: 'Nasi Goreng',
                  uom_code: 'pcs',
                  qty: '2.0000',
                  conversion_factor: '1.0000',
                  qty_base: '2.0000',
                  unit_price: 10_000,
                  price_source: 'OUTLET',
                  is_open_price: false,
                  taxable: true,
                  tax_code: 'PB1',
                  product_type: 'MENU_FNB',
                  track_stock: false,
                  discount_type: null,
                  discount_pct: null,
                  discount_input: null,
                  discount_approved_by: null,
                  line_gross: calc.lines[0]!.lineGross,
                  line_discount: 0,
                  line_net: calc.lines[0]!.lineNet,
                  bill_discount_alloc: 0,
                  service_alloc: calc.lines[0]!.serviceAlloc,
                  tax_alloc: calc.lines[0]!.taxAlloc,
                  note: null,
                  source_bill_item_id: null,
                },
                {
                  id: linePpnId,
                  line_no: 2,
                  line_kind: 'ITEM',
                  product_id: env.pPpnId,
                  sku_id: env.sPpnId,
                  uom_id: env.pcsId,
                  sku_code: 'TUMBLER-1',
                  item_name: 'Tumbler',
                  uom_code: 'pcs',
                  qty: '2.0000',
                  conversion_factor: '1.0000',
                  qty_base: '2.0000',
                  unit_price: 10_000,
                  price_source: 'OUTLET',
                  is_open_price: false,
                  taxable: true,
                  tax_code: 'PPN',
                  product_type: 'RETAIL',
                  track_stock: false,
                  discount_type: null,
                  discount_pct: null,
                  discount_input: null,
                  discount_approved_by: null,
                  line_gross: calc.lines[1]!.lineGross,
                  line_discount: 0,
                  line_net: calc.lines[1]!.lineNet,
                  bill_discount_alloc: 0,
                  service_alloc: calc.lines[1]!.serviceAlloc,
                  tax_alloc: calc.lines[1]!.taxAlloc,
                  note: null,
                  source_bill_item_id: null,
                },
              ],
              payments: [
                {
                  id: idGen.newId(),
                  seq: 1,
                  method_id: env.qrisId,
                  method_code: 'QRIS',
                  method_name: 'QRIS',
                  method_kind: 'NON_CASH',
                  amount_applied: settlement.payments[0]!.applied,
                  cash_tendered: null,
                  change_given: null,
                  reference: null,
                  is_rounding_settler: false,
                },
              ],
            },
          },
        ],
      },
      { schemaVersion: 2, appVersion: 'v0.1.0', syncProtocol: 1, requestRef: 'cn-dual-setup' },
    )
    expect(rSetup.results.map((r) => r.outcome)).toEqual(['ACK'])

    // Partial return of 1 PB1 + 1 PPN (V-84)
    const cnCalc = calcCreditNote({
      lines: [
        {
          qtySold: parseQty('2'),
          qtyAlreadyReturned: parseQty('0'),
          qtyReturn: parseQty('1'),
          originalNet: toMoney(20_000),
          originalScAlloc: toMoney(1_000),
          originalTaxAlloc: toMoney(2_100),
          returnedSoFar: { net: toMoney(0), sc: toMoney(0), tax: toMoney(0) },
        },
        {
          qtySold: parseQty('2'),
          qtyAlreadyReturned: parseQty('0'),
          qtyReturn: parseQty('1'),
          originalNet: toMoney(20_000),
          originalScAlloc: toMoney(0),
          originalTaxAlloc: toMoney(2_200),
          returnedSoFar: { net: toMoney(0), sc: toMoney(0), tax: toMoney(0) },
        },
      ],
      priceTaxMode: 'EXCLUSIVE',
      refund: { method: 'ORIGINAL', cashRoundingUnit: 0 },
    })

    const cnId1 = idGen.newId()
    const rCn1 = await processPush(
      env.syncDevice,
      {
        sent_at_device: '2026-11-20T10:00:00.000Z',
        clock_offset_ms: 0,
        commands: [
          {
            id: cnId1,
            type: 'FinalizeCreditNote',
            schema_version: 1,
            device_seq: 2,
            depends_on: [saleId],
            created_at_device: '2026-11-20T10:00:00.000Z',
            payload: {
              credit_note: {
                id: cnId1,
                shift_id: shiftId,
                created_by: env.actor.appUserId,
                approved_by: env.supId,
                created_at_device: '2026-11-20T10:00:00.000Z',
                clock_offset_ms: 0,
                occurred_at: '2026-11-20T10:00:00.000Z',
                business_date: bd,
                cn_no: formatInvoiceNo({ prefix: 'OUT01-POS01', kind: 'CREDIT_NOTE', period, seq: 1 }),
                cn_prefix: 'OUT01-POS01',
                cn_period: period,
                cn_seq: 1,
                original_sale_id: saleId,
                original_invoice_no: formatInvoiceNo({ prefix: 'OUT01-POS01', kind: 'INVOICE', period, seq: 1 }),
                reason_code: 'CUSTOMER_REQUEST',
                reason_text: null,
                price_tax_mode: 'EXCLUSIVE',
                cash_rounding_unit: 0,
                receipt_locale: 'id-ID',
                net_total: cnCalc.netTotal,
                service_total: cnCalc.scTotal,
                tax_total: cnCalc.taxTotal,
                refund_gross: cnCalc.refundGross,
                rounding: cnCalc.rounding,
                outlet_timezone: 'Asia/Jakarta',
              },
              lines: [
                {
                  id: idGen.newId(),
                  line_no: 1,
                  sale_line_id: linePb1Id,
                  qty_returned: '1.0000',
                  qty_returned_base: '1.0000',
                  refund_net: cnCalc.lines[0]!.net,
                  refund_service: cnCalc.lines[0]!.sc,
                  refund_tax: cnCalc.lines[0]!.tax,
                  is_final_return: cnCalc.lines[0]!.isLast,
                  disposition: 'BUANG',
                },
                {
                  id: idGen.newId(),
                  line_no: 2,
                  sale_line_id: linePpnId,
                  qty_returned: '1.0000',
                  qty_returned_base: '1.0000',
                  refund_net: cnCalc.lines[1]!.net,
                  refund_service: cnCalc.lines[1]!.sc,
                  refund_tax: cnCalc.lines[1]!.tax,
                  is_final_return: cnCalc.lines[1]!.isLast,
                  disposition: 'KEMBALI_STOK',
                },
              ],
              refunds: [
                {
                  id: idGen.newId(),
                  seq: 1,
                  method_id: env.qrisId,
                  method_code: 'QRIS',
                  method_name: 'QRIS',
                  method_kind: 'NON_CASH',
                  amount_applied: cnCalc.refundGross,
                  reference: null,
                },
              ],
            },
          },
        ],
      },
      { schemaVersion: 1, appVersion: 'v0.1.0', syncProtocol: 1, requestRef: 'cn-dual-1' },
    )
    expect(rCn1.results[0]!.outcome).toBe('ACK')

    const taxByCode = await withTenant(env.tenantId, (tx) =>
      tx.execute<{ tax_code: string | null; tax_sum: string }>(
        sql`SELECT sl.tax_code, SUM(cnl.refund_tax)::text AS tax_sum
            FROM credit_note_line cnl
            JOIN sale_line sl ON sl.id = cnl.sale_line_id
            WHERE cnl.credit_note_id = ${cnId1}
            GROUP BY sl.tax_code
            ORDER BY sl.tax_code`,
      ),
    )
    expect(taxByCode.rows).toEqual([
      { tax_code: 'PB1', tax_sum: '1050' },
      { tax_code: 'PPN', tax_sum: '1100' },
    ])

    // SHARE line return on PPN_PB1 equal split (V-83 share 1, PB1 SHARE line only)
    const shareSaleId = idGen.newId()
    const sharePb1LineId = idGen.newId()
    const shareCnId = idGen.newId()
    const rShare = await processPush(
      env.syncDevice,
      {
        sent_at_device: '2026-11-20T10:05:00.000Z',
        clock_offset_ms: 0,
        commands: [
          {
            id: shareSaleId,
            type: 'FinalizeSale',
            schema_version: 2,
            device_seq: 3,
            depends_on: [],
            created_at_device: '2026-11-20T10:05:00.000Z',
            payload: {
              sale: {
                id: shareSaleId,
                shift_id: shiftId,
                created_by: env.actor.appUserId,
                created_at_device: '2026-11-20T10:05:00.000Z',
                clock_offset_ms: 0,
                occurred_at: '2026-11-20T10:05:00.000Z',
                business_date: bd,
                invoice_no: formatInvoiceNo({ prefix: 'OUT01-POS01', kind: 'INVOICE', period, seq: 2 }),
                invoice_prefix: 'OUT01-POS01',
                invoice_period: period,
                invoice_seq: 2,
                legal_entity_id: env.le.id,
                legal_entity_npwp: env.le.npwp,
                legal_entity_is_pkp: env.le.isPkp,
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
                gross_total: 11668,
                line_discount_total: 0,
                bill_discount_type: null,
                bill_discount_pct: null,
                bill_discount_input: null,
                bill_discount_total: 0,
                discount_approved_by: null,
                net_subtotal: 11668,
                service_charge: 333,
                tax_base: 10334,
                tax_amount: 1066,
                dpp: 10334,
                grand_total: 13067,
                rounding: 0,
                customer_name: null,
                customer_phone: null,
                catalog_cursor: env.version,
                bill_id: null,
                bill_ref: null,
                outlet_timezone: 'Asia/Jakarta',
              },
              lines: [
                {
                  id: sharePb1LineId,
                  line_no: 1,
                  line_kind: 'SHARE',
                  product_id: null,
                  sku_id: null,
                  uom_id: null,
                  sku_code: 'SHARE-1/3-PB1',
                  item_name: 'Bagian 1/3 · PB1 (B-001)',
                  uom_code: 'share',
                  qty: '1',
                  conversion_factor: '1',
                  qty_base: '1',
                  unit_price: 6667,
                  price_source: 'TENANT_DEFAULT',
                  is_open_price: false,
                  taxable: true,
                  tax_code: 'PB1',
                  product_type: null,
                  track_stock: null,
                  discount_type: null,
                  discount_pct: null,
                  discount_input: null,
                  discount_approved_by: null,
                  line_gross: 6667,
                  line_discount: 0,
                  line_net: 6667,
                  bill_discount_alloc: 0,
                  service_alloc: 333,
                  tax_alloc: 700,
                  note: null,
                  source_bill_item_id: null,
                },
                {
                  id: idGen.newId(),
                  line_no: 2,
                  line_kind: 'SHARE',
                  product_id: null,
                  sku_id: null,
                  uom_id: null,
                  sku_code: 'SHARE-1/3-PPN',
                  item_name: 'Bagian 1/3 · PPN (B-001)',
                  uom_code: 'share',
                  qty: '1',
                  conversion_factor: '1',
                  qty_base: '1',
                  unit_price: 3334,
                  price_source: 'TENANT_DEFAULT',
                  is_open_price: false,
                  taxable: true,
                  tax_code: 'PPN',
                  product_type: null,
                  track_stock: null,
                  discount_type: null,
                  discount_pct: null,
                  discount_input: null,
                  discount_approved_by: null,
                  line_gross: 3334,
                  line_discount: 0,
                  line_net: 3334,
                  bill_discount_alloc: 0,
                  service_alloc: 0,
                  tax_alloc: 366,
                  note: null,
                  source_bill_item_id: null,
                },
                {
                  id: idGen.newId(),
                  line_no: 3,
                  line_kind: 'SHARE',
                  product_id: null,
                  sku_id: null,
                  uom_id: null,
                  sku_code: 'SHARE-1/3-FREE',
                  item_name: 'Bagian 1/3 · FREE (B-001)',
                  uom_code: 'share',
                  qty: '1',
                  conversion_factor: '1',
                  qty_base: '1',
                  unit_price: 1667,
                  price_source: 'TENANT_DEFAULT',
                  is_open_price: false,
                  taxable: false,
                  product_type: null,
                  track_stock: null,
                  discount_type: null,
                  discount_pct: null,
                  discount_input: null,
                  discount_approved_by: null,
                  line_gross: 1667,
                  line_discount: 0,
                  line_net: 1667,
                  bill_discount_alloc: 0,
                  service_alloc: 0,
                  tax_alloc: 0,
                  note: null,
                  source_bill_item_id: null,
                },
              ],
              payments: [
                {
                  id: idGen.newId(),
                  seq: 1,
                  method_id: env.qrisId,
                  method_code: 'QRIS',
                  method_name: 'QRIS',
                  method_kind: 'NON_CASH',
                  amount_applied: 13067,
                  cash_tendered: null,
                  change_given: null,
                  reference: null,
                  is_rounding_settler: false,
                },
              ],
            },
          },
          {
            id: shareCnId,
            type: 'FinalizeCreditNote',
            schema_version: 1,
            device_seq: 4,
            depends_on: [shareSaleId],
            created_at_device: '2026-11-20T10:06:00.000Z',
            payload: {
              credit_note: {
                id: shareCnId,
                shift_id: shiftId,
                created_by: env.actor.appUserId,
                approved_by: env.supId,
                created_at_device: '2026-11-20T10:06:00.000Z',
                clock_offset_ms: 0,
                occurred_at: '2026-11-20T10:06:00.000Z',
                business_date: bd,
                cn_no: formatInvoiceNo({ prefix: 'OUT01-POS01', kind: 'CREDIT_NOTE', period, seq: 2 }),
                cn_prefix: 'OUT01-POS01',
                cn_period: period,
                cn_seq: 2,
                original_sale_id: shareSaleId,
                original_invoice_no: formatInvoiceNo({ prefix: 'OUT01-POS01', kind: 'INVOICE', period, seq: 2 }),
                reason_code: 'CUSTOMER_REQUEST',
                reason_text: null,
                price_tax_mode: 'EXCLUSIVE',
                cash_rounding_unit: 0,
                receipt_locale: 'id-ID',
                net_total: 6667,
                service_total: 333,
                tax_total: 700,
                refund_gross: 7700,
                rounding: 0,
                outlet_timezone: 'Asia/Jakarta',
              },
              lines: [
                {
                  id: idGen.newId(),
                  line_no: 1,
                  sale_line_id: sharePb1LineId,
                  qty_returned: '1',
                  qty_returned_base: '1',
                  refund_net: 6667,
                  refund_service: 333,
                  refund_tax: 700,
                  is_final_return: true,
                  disposition: null,
                },
              ],
              refunds: [
                {
                  id: idGen.newId(),
                  seq: 1,
                  method_id: env.qrisId,
                  method_code: 'QRIS',
                  method_name: 'QRIS',
                  method_kind: 'NON_CASH',
                  amount_applied: 7700,
                  reference: null,
                },
              ],
            },
          },
        ],
      },
      { schemaVersion: 2, appVersion: 'v0.1.0', syncProtocol: 1, requestRef: 'cn-dual-share' },
    )
    expect(rShare.results.map((r) => r.outcome)).toEqual(['ACK', 'ACK'])
  })
})
