import { webcrypto } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { FinalizeSalePayloadV2 } from '~/lib/contracts'
import { createIdGenerator, formatInvoiceNo, invoicePeriod, parseQty, toMoney } from '~/lib/kernel'
import { calcAndSettle, type SaleCalcInput } from '~/lib/sales-calc'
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

const testOp = { platformUserId: idGen.newId(), email: 'op-dual-fs@example.test' }

async function setupDualTaxSaleEnv(slug: string) {
  const email = `owner-${slug}@example.test`
  const created = await createTenant(testOp, {
    name: `DualFS ${slug}`,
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
  const le = await createLegalEntity(actor, {
    name: 'PT Dual Pajak',
    isPkp: true,
    npwp: '012345678901234',
  })
  const outlet = await createOutlet(actor, {
    legalEntityId: le.id,
    code: 'OUT01',
    name: 'Outlet Dual',
    timezone: 'Asia/Jakarta',
    dayCutoffTime: '00:00',
    priceTaxMode: 'EXCLUSIVE',
  })
  const reg = await createRegister(actor, {
    outletId: outlet.id,
    code: 'POS01',
    name: 'Kasir 1',
    registerType: 'CASHIER',
    invoicePrefix: 'OUT01-POS01',
  })
  const pairing = await createPairingCode(actor, reg.id)
  const enrolled = await enrollDevice(
    { slug, code: pairing.code, device_name: 'POS Tablet' },
    '10.4.0.10',
    { minDelayMs: 0 },
  )
  const syncDevice: SyncDeviceIdentity = {
    tenantId: created.tenantId,
    deviceId: enrolled.device_id,
    registerId: reg.id,
    outletId: outlet.id,
    registerType: 'CASHIER',
  }

  const seeded = await masterTx(created.tenantId, async (c, v) => {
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
        `INSERT INTO uom (tenant_id, version, code, name) VALUES ($1, $2, 'pcs', 'Pieces') RETURNING id`,
        [created.tenantId, v],
      )
    ).rows[0]!.id

    const skuSpecs = [
      { key: 'sku-pb1', catId: catPb1, code: 'NASGOR', price: 20000 },
      { key: 'sku-ppn', catId: catPpn, code: 'TUMBLER', price: 10000 },
      { key: 'sku-exempt', catId: catPb1, code: 'AIR', price: 5000 },
    ] as const

    const skus: Record<string, { productId: string; skuId: string; code: string; name: string }> = {}
    for (const spec of skuSpecs) {
      const pId = (
        await c.query<{ id: string }>(
          `INSERT INTO product (tenant_id, version, category_id, code, name, base_uom_id, is_open_price)
           VALUES ($1, $2, $3, $4, $5, $6, false) RETURNING id`,
          [created.tenantId, v, spec.catId, spec.code, spec.code, pcsId],
        )
      ).rows[0]!.id
      const sId = (
        await c.query<{ id: string }>(
          `INSERT INTO sku (tenant_id, version, product_id, sku_code, is_default)
           VALUES ($1, $2, $3, $4, true) RETURNING id`,
          [created.tenantId, v, pId, `${spec.code}-1`],
        )
      ).rows[0]!.id
      await c.query(
        `INSERT INTO sku_uom (tenant_id, version, sku_id, uom_id, conversion_factor, is_base)
         VALUES ($1, $2, $3, $4, 1, true)`,
        [created.tenantId, v, sId, pcsId],
      )
      await c.query(
        `INSERT INTO price_entry (tenant_id, version, sku_id, uom_id, outlet_id, price)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [created.tenantId, v, sId, pcsId, outlet.id, spec.price],
      )
      skus[spec.key] = { productId: pId, skuId: sId, code: `${spec.code}-1`, name: spec.code }
    }

    const existingCash = await c.query<{ id: string }>(
      `SELECT id FROM payment_method WHERE tenant_id = $1 AND code = 'CASH' AND deleted_at IS NULL LIMIT 1`,
      [created.tenantId],
    )
    const cashMethodId = existingCash.rows[0]!.id

    await c.query(
      `INSERT INTO tax_rate_history (tenant_id, version, outlet_id, tax_code, rate, effective_from)
       VALUES ($1, $2, $3, 'PPN', 11.0000, '2026-01-01'),
              ($1, $2, $3, 'PB1', 10.0000, '2026-01-01')`,
      [created.tenantId, v, outlet.id],
    )

    const shiftId = idGen.newId()
    const shiftCmdId = idGen.newId()
    await c.query(
      `INSERT INTO idempotency_command (command_id, tenant_id, device_id, register_id, outlet_id, command_type, schema_version, device_seq, payload_hash, status, result)
       VALUES ($1, $2, $3, $4, $5, 'OpenShift', 1, 0, repeat('a', 64), 'ACKED', '{}'::jsonb)`,
      [shiftCmdId, created.tenantId, enrolled.device_id, reg.id, outlet.id],
    )
    await c.query(
      `INSERT INTO cash_cashier (id, tenant_id, outlet_id, register_id, device_id, created_by, created_at_device, clock_offset_ms, occurred_at, business_date, command_id, schema_version, opening_cash)
       VALUES ($1, $2, $3, $4, $5, $6, now(), 0, now(), '2026-11-20', $7, 1, 300000)`,
      [shiftId, created.tenantId, outlet.id, reg.id, enrolled.device_id, actor.appUserId, shiftCmdId],
    )

    return { pcsId, skus, cashMethodId, shiftId, version: v }
  })

  return {
    tenantId: created.tenantId,
    actor,
    le,
    outlet,
    syncDevice,
    ...seeded,
  }
}

function buildDualSaleEnv(
  env: Awaited<ReturnType<typeof setupDualTaxSaleEnv>>,
  opts: {
    invoiceSeq: number
    deviceSeq: number
    ppnRate?: string
    pb1Rate?: string
    mutatePayload?: (p: Record<string, unknown>) => void
  },
) {
  const ppnRate = opts.ppnRate ?? '11.0000'
  const pb1Rate = opts.pb1Rate ?? '10.0000'
  const calcInput: SaleCalcInput = {
    lines: [
      { lineNo: 1, skuId: 'sku-pb1', uomId: env.pcsId, qty: parseQty('1'), unitPrice: toMoney(20000), taxable: true, taxCode: 'PB1' },
      { lineNo: 2, skuId: 'sku-ppn', uomId: env.pcsId, qty: parseQty('1'), unitPrice: toMoney(10000), taxable: true, taxCode: 'PPN' },
      { lineNo: 3, skuId: 'sku-exempt', uomId: env.pcsId, qty: parseQty('1'), unitPrice: toMoney(5000), taxable: false },
    ],
    config: {
      priceTaxMode: 'EXCLUSIVE',
      taxProfile: 'PPN_PB1',
      taxRate: '0',
      ppnRate,
      pb1Rate,
      serviceChargeEnabled: true,
      serviceChargeRate: '5.0000',
      serviceChargeTaxable: true,
    },
  }
  const { calc, settlement } = calcAndSettle(
    calcInput,
    [{ kind: 'CASH', methodCode: 'CASH', amount: toMoney(40000) }],
    0,
  )
  const bd = '2026-11-20'
  const period = invoicePeriod(bd)
  const prefix = 'OUT01-POS01'
  const saleId = idGen.newId()
  const occurredAt = '2026-11-20T10:00:00.000Z'

  const payload = {
    sale: {
      id: saleId,
      shift_id: env.shiftId,
      created_by: env.actor.appUserId,
      created_at_device: occurredAt,
      clock_offset_ms: 0,
      occurred_at: occurredAt,
      business_date: bd,
      invoice_no: formatInvoiceNo({ prefix, kind: 'INVOICE', period, seq: opts.invoiceSeq }),
      invoice_prefix: prefix,
      invoice_period: period,
      invoice_seq: opts.invoiceSeq,
      legal_entity_id: env.le.id,
      legal_entity_npwp: env.le.npwp,
      legal_entity_is_pkp: env.le.isPkp,
      price_tax_mode: 'EXCLUSIVE',
      tax_profile: 'PPN_PB1',
      tax_rate: '0',
      ppn_rate: ppnRate,
      pb1_rate: pb1Rate,
      tax_rate_id: null,
      service_charge_rate: '5.0000',
      service_charge_taxable: true,
      cash_rounding_unit: 0,
      receipt_locale: 'id-ID',
      currency: 'IDR',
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
      catalog_cursor: env.version,
      bill_id: null,
      bill_ref: null,
      outlet_timezone: 'Asia/Jakarta',
    },
    lines: calcInput.lines.map((cl, i) => {
      const lc = calc.lines[i]!
      const skuInfo = env.skus[cl.skuId]!
      return {
        id: idGen.newId(),
        line_no: cl.lineNo,
        line_kind: 'ITEM',
        product_id: skuInfo.productId,
        sku_id: skuInfo.skuId,
        uom_id: env.pcsId,
        sku_code: skuInfo.code,
        item_name: skuInfo.name,
        uom_code: 'pcs',
        conversion_factor: '1',
        qty: '1',
        qty_base: '1',
        unit_price: cl.unitPrice,
        price_source: 'OUTLET',
        is_open_price: false,
        taxable: cl.taxable,
        ...(cl.taxCode ? { tax_code: cl.taxCode } : {}),
        product_type: cl.taxCode === 'PB1' ? 'MENU_FNB' : 'RETAIL',
        track_stock: false,
        discount_type: null,
        discount_pct: null,
        discount_input: null,
        discount_approved_by: null,
        line_gross: lc.lineGross,
        line_discount: lc.lineDiscount,
        line_net: lc.lineNet,
        bill_discount_alloc: lc.billDiscountAlloc,
        service_alloc: lc.serviceAlloc,
        tax_alloc: lc.taxAlloc,
        note: null,
        source_bill_item_id: null,
      }
    }),
    payments: settlement.payments.map((p, idx) => ({
      id: idGen.newId(),
      seq: idx + 1,
      method_id: env.cashMethodId,
      method_code: 'CASH',
      method_name: 'Tunai',
      method_kind: p.kind,
      amount_applied: p.applied,
      cash_tendered: p.tendered,
      change_given: p.change,
      is_rounding_settler: idx === 0,
      reference: p.reference,
    })),
  }

  opts.mutatePayload?.(payload as unknown as Record<string, unknown>)

  return {
    saleId,
    payload,
    envelope: {
      id: idGen.newId(),
      type: 'FinalizeSale' as const,
      schema_version: 2,
      device_seq: opts.deviceSeq,
      depends_on: [],
      created_at_device: occurredAt,
      payload,
    },
  }
}

describe('FinalizeSale PPN_PB1 dual-tax integration', () => {
  beforeEach(() => {
    resetEnvForTests()
    resetLimitersForTests()
    __resetPushLimitsForTests()
    __clearDeviceAuthCacheForTests()
    __clearTenantCacheForTests()
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    await closePools()
  })

  it('persists ppn_rate, pb1_rate, and line tax_code; verifies dual-tax calc; flags TARIF_BERBEDA on mismatch', async () => {
    const env = await setupDualTaxSaleEnv(uniqueSlug('dual-fs'))

    // 1. Happy path matching V-80
    const pushMeta = { schemaVersion: 2, appVersion: 'v0.1.0', syncProtocol: 1, requestRef: 'req-dual-1' }
    const happy = buildDualSaleEnv(env, { invoiceSeq: 1, deviceSeq: 1 })
    FinalizeSalePayloadV2.parse(happy.envelope.payload)
    const res1 = await processPush(
      env.syncDevice,
      { sent_at_device: '2026-11-20T10:00:00.000Z', clock_offset_ms: 0, commands: [happy.envelope] },
      pushMeta,
    )
    expect(res1.results[0]!.outcome, JSON.stringify(res1.results[0])).toBe('ACK')
    if (res1.results[0]!.outcome !== 'ACK') throw new Error('expected ACK')
    expect(res1.results[0]!.result.flags).toEqual([])

    const dbRow = await withTenant(env.tenantId, async (tx) => {
      const s = await tx.execute<{ ppn_rate: string; pb1_rate: string; tax_amount: number }>(
        sql`SELECT ppn_rate::text, pb1_rate::text, tax_amount FROM sale WHERE id = ${happy.saleId}`,
      )
      const lines = await tx.execute<{ line_no: number; tax_code: string | null; tax_alloc: number }>(
        sql`SELECT line_no, tax_code, tax_alloc FROM sale_line WHERE sale_id = ${happy.saleId} ORDER BY line_no`,
      )
      return { sale: s.rows[0]!, lines: lines.rows }
    })
    expect(Number(dbRow.sale.ppn_rate)).toBe(11)
    expect(Number(dbRow.sale.pb1_rate)).toBe(10)
    expect(dbRow.sale.tax_amount).toBe(3200)
    expect(dbRow.lines).toEqual([
      { line_no: 1, tax_code: 'PB1', tax_alloc: 2100 },
      { line_no: 2, tax_code: 'PPN', tax_alloc: 1100 },
      { line_no: 3, tax_code: null, tax_alloc: 0 },
    ])

    // 2. Tampered tax_amount is rejected
    const tampered = buildDualSaleEnv(env, {
      invoiceSeq: 2,
      deviceSeq: 2,
      mutatePayload: (p) => {
        const s = p.sale as Record<string, unknown>
        s.tax_amount = 9999
      },
    })
    const res2 = await processPush(
      env.syncDevice,
      { sent_at_device: '2026-11-20T10:00:00.000Z', clock_offset_ms: 0, commands: [tampered.envelope] },
      { ...pushMeta, requestRef: 'req-dual-2' },
    )
    expect(res2.results[0]!.outcome).toBe('ACK')
    if (res2.results[0]!.outcome !== 'ACK') throw new Error('expected ACK')
    expect(res2.results[0]!.result.flags).toContain('SELISIH_HITUNG')

    // 3. Stale rate raises TARIF_BERBEDA
    const stale = buildDualSaleEnv(env, { invoiceSeq: 3, deviceSeq: 3, ppnRate: '12.0000' })
    const res3 = await processPush(
      env.syncDevice,
      { sent_at_device: '2026-11-20T10:00:00.000Z', clock_offset_ms: 0, commands: [stale.envelope] },
      { ...pushMeta, requestRef: 'req-dual-3' },
    )
    expect(res3.results[0]!.outcome).toBe('ACK')
    if (res3.results[0]!.outcome !== 'ACK') throw new Error('expected ACK')
    expect(res3.results[0]!.result.flags).toContain('TARIF_BERBEDA')

    // 4. Immutability trigger blocks direct UPDATE of ppn_rate/pb1_rate
    await expect(
      withTenant(env.tenantId, (tx) =>
        tx.execute(sql`UPDATE sale SET ppn_rate = 12 WHERE id = ${happy.saleId}`),
      ),
    ).rejects.toThrow()

    // 5. Equal split SHARE lines per tax group (V-83 share 1: 13,067)
    const sharePayload = {
      sale: {
        ...happy.payload.sale,
        id: idGen.newId(),
        invoice_no: formatInvoiceNo({ prefix: 'OUT01-POS01', kind: 'INVOICE', period: invoicePeriod('2026-11-20'), seq: 4 }),
        invoice_seq: 4,
        gross_total: 11668,
        net_subtotal: 11668,
        service_charge: 333,
        tax_base: 10334,
        tax_amount: 1066,
        dpp: 10334,
        grand_total: 13067,
      },
      lines: [
        {
          id: idGen.newId(),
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
          method_id: env.cashMethodId,
          method_code: 'CASH',
          method_name: 'Tunai',
          method_kind: 'CASH',
          amount_applied: 13067,
          cash_tendered: 15000,
          change_given: 1933,
          is_rounding_settler: true,
          reference: null,
        },
      ],
    }
    const shareRes = await processPush(
      env.syncDevice,
      {
        sent_at_device: '2026-11-20T10:05:00.000Z',
        clock_offset_ms: 0,
        commands: [
          {
            id: idGen.newId(),
            type: 'FinalizeSale',
            schema_version: 2,
            device_seq: 4,
            depends_on: [],
            created_at_device: '2026-11-20T10:05:00.000Z',
            payload: sharePayload,
          },
        ],
      },
      { ...pushMeta, requestRef: 'req-dual-share-1' },
    )
    expect(shareRes.results[0]!.outcome).toBe('ACK')
    if (shareRes.results[0]!.outcome !== 'ACK') throw new Error('expected ACK')
    expect(shareRes.results[0]!.result.flags).toEqual([])

    // Mutate one SHARE tax_alloc by +1 without changing header -> SELISIH_HITUNG
    const badSharePayload = structuredClone(sharePayload)
    badSharePayload.sale.id = idGen.newId()
    badSharePayload.sale.invoice_no = formatInvoiceNo({
      prefix: 'OUT01-POS01',
      kind: 'INVOICE',
      period: invoicePeriod('2026-11-20'),
      seq: 5,
    })
    badSharePayload.sale.invoice_seq = 5
    badSharePayload.lines.forEach((l) => {
      l.id = idGen.newId()
    })
    badSharePayload.lines[0]!.tax_alloc += 1
    badSharePayload.payments[0]!.id = idGen.newId()

    const badShareRes = await processPush(
      env.syncDevice,
      {
        sent_at_device: '2026-11-20T10:06:00.000Z',
        clock_offset_ms: 0,
        commands: [
          {
            id: idGen.newId(),
            type: 'FinalizeSale',
            schema_version: 2,
            device_seq: 5,
            depends_on: [],
            created_at_device: '2026-11-20T10:06:00.000Z',
            payload: badSharePayload,
          },
        ],
      },
      { ...pushMeta, requestRef: 'req-dual-share-2' },
    )
    expect(badShareRes.results[0]!.outcome).toBe('ACK')
    if (badShareRes.results[0]!.outcome !== 'ACK') throw new Error('expected ACK')
    expect(badShareRes.results[0]!.result.flags).toContain('SELISIH_HITUNG')
  })
})
