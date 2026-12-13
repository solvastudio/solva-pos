import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools, withTenant } from '~/server/db'
import { ownerClient, withClient } from './helpers/db'
import { newTestId, setupFnbTenant } from './helpers/fnb'
import { masterTx } from './helpers/master'

async function expectDbError(p: Promise<unknown>, pattern: RegExp): Promise<void> {
  try {
    await p
    expect.unreachable(`Expected DB error matching ${pattern}`)
  } catch (err) {
    const e = err as { message?: string; cause?: { message?: string; constraint?: string } }
    const msg = `${e.cause?.constraint ?? ''} ${e.cause?.message ?? ''} ${e.message ?? ''}`
    expect(msg).toMatch(pattern)
  }
}

describe('dual tax schema & constraints (Phase 14)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    await closePools()
  })

  it('enforces PPN_PB1 outlet, sale rate pair/immutability, sale_line tax_code, and category/product tax_code CHECKs', async () => {
    const f = await setupFnbTenant('dt-schema')

    // 1. UPDATE outlet SET tax_profile = 'PPN_PB1' succeeds at DB level (PKP rule is in service)
    await masterTx(f.tenantId, async (c, v) => {
      await c.query(
        `UPDATE outlet SET tax_profile = 'PPN_PB1', version = $1 WHERE id = $2::uuid`,
        [v, f.outletA],
      )
    })

    // 2. sale with tax_profile='PPN_PB1' without ppn_rate/pb1_rate -> ck_sale__dual_tax_rates
    const cmd1 = newTestId()
    const saleBadDual = newTestId()
    await withTenant(f.tenantId, async (tx) => {
      await tx.execute(sql`
        INSERT INTO idempotency_command (command_id, tenant_id, device_id, register_id, outlet_id, command_type, schema_version, device_seq, payload_hash, status, result)
        VALUES (${cmd1}::uuid, ${f.tenantId}::uuid, ${f.cashierDev.deviceId}::uuid, ${f.cashierRegId}::uuid, ${f.outletA}::uuid, 'FinalizeSale', 2, 910001, repeat('a', 64), 'ACKED', '{}'::jsonb)
      `)
      await expectDbError(
        tx.execute(sql`
          INSERT INTO sale (
            id, tenant_id, outlet_id, register_id, device_id, created_by,
            created_at_device, clock_offset_ms, occurred_at, business_date,
            command_id, schema_version, invoice_no, invoice_prefix, invoice_period, invoice_seq, invoice_conflict_idx,
            shift_id, legal_entity_id, status, price_tax_mode, tax_profile, tax_rate,
            service_charge_rate, service_charge_taxable, cash_rounding_unit, receipt_locale, legal_entity_is_pkp,
            gross_total, net_subtotal, grand_total, rounding
          ) VALUES (
            ${saleBadDual}::uuid, ${f.tenantId}::uuid, ${f.outletA}::uuid, ${f.cashierRegId}::uuid, ${f.cashierDev.deviceId}::uuid, ${f.appUserId}::uuid,
            now(), 0, now(), '2026-11-20',
            ${cmd1}::uuid, 2, 'CAS1-1126-000001', 'CAS1', '1126', 1, 0,
            ${f.cashierShiftId}::uuid, ${f.legalEntityId}::uuid, 'PAID', 'EXCLUSIVE', 'PPN_PB1', 0,
            0, true, 100, 'id-ID', true,
            10000, 10000, 10000, 0
          )
        `),
        /ck_sale__dual_tax_rates/,
      )
    })

    // 3. sale with tax_profile='PPN' and ppn_rate=11 -> ck_sale__single_tax_rates
    await withTenant(f.tenantId, async (tx) => {
      await tx.execute(sql`
        INSERT INTO idempotency_command (command_id, tenant_id, device_id, register_id, outlet_id, command_type, schema_version, device_seq, payload_hash, status, result)
        VALUES (${cmd1}::uuid, ${f.tenantId}::uuid, ${f.cashierDev.deviceId}::uuid, ${f.cashierRegId}::uuid, ${f.outletA}::uuid, 'FinalizeSale', 2, 910002, repeat('b', 64), 'ACKED', '{}'::jsonb)
      `)
      await expectDbError(
        tx.execute(sql`
          INSERT INTO sale (
            id, tenant_id, outlet_id, register_id, device_id, created_by,
            created_at_device, clock_offset_ms, occurred_at, business_date,
            command_id, schema_version, invoice_no, invoice_prefix, invoice_period, invoice_seq, invoice_conflict_idx,
            shift_id, legal_entity_id, status, price_tax_mode, tax_profile, tax_rate, ppn_rate,
            service_charge_rate, service_charge_taxable, cash_rounding_unit, receipt_locale, legal_entity_is_pkp,
            gross_total, net_subtotal, grand_total, rounding
          ) VALUES (
            ${saleBadDual}::uuid, ${f.tenantId}::uuid, ${f.outletA}::uuid, ${f.cashierRegId}::uuid, ${f.cashierDev.deviceId}::uuid, ${f.appUserId}::uuid,
            now(), 0, now(), '2026-11-20',
            ${cmd1}::uuid, 2, 'CAS1-1126-000002', 'CAS1', '1126', 2, 0,
            ${f.cashierShiftId}::uuid, ${f.legalEntityId}::uuid, 'PAID', 'EXCLUSIVE', 'PPN', 11, 11,
            0, true, 100, 'id-ID', true,
            10000, 10000, 11100, 0
          )
        `),
        /ck_sale__single_tax_rates/,
      )
    })

    // 4. Valid PPN_PB1 sale + immutable ppn_rate trigger
    const validSaleId = newTestId()
    const validCmdId = newTestId()
    await withTenant(f.tenantId, async (tx) => {
      await tx.execute(sql`
        INSERT INTO idempotency_command (command_id, tenant_id, device_id, register_id, outlet_id, command_type, schema_version, device_seq, payload_hash, status, result)
        VALUES (${validCmdId}::uuid, ${f.tenantId}::uuid, ${f.cashierDev.deviceId}::uuid, ${f.cashierRegId}::uuid, ${f.outletA}::uuid, 'FinalizeSale', 2, 910003, repeat('c', 64), 'ACKED', '{}'::jsonb)
      `)
      await tx.execute(sql`
        INSERT INTO sale (
          id, tenant_id, outlet_id, register_id, device_id, created_by,
          created_at_device, clock_offset_ms, occurred_at, business_date,
          command_id, schema_version, invoice_no, invoice_prefix, invoice_period, invoice_seq, invoice_conflict_idx,
          shift_id, legal_entity_id, status, price_tax_mode, tax_profile, tax_rate, ppn_rate, pb1_rate,
          service_charge_rate, service_charge_taxable, cash_rounding_unit, receipt_locale, legal_entity_is_pkp,
          gross_total, net_subtotal, tax_base, tax_amount, dpp, grand_total, rounding
        ) VALUES (
          ${validSaleId}::uuid, ${f.tenantId}::uuid, ${f.outletA}::uuid, ${f.cashierRegId}::uuid, ${f.cashierDev.deviceId}::uuid, ${f.appUserId}::uuid,
          now(), 0, now(), '2026-11-20',
          ${validCmdId}::uuid, 2, 'CAS1-1126-000003', 'CAS1', '1126', 3, 0,
          ${f.cashierShiftId}::uuid, ${f.legalEntityId}::uuid, 'PAID', 'EXCLUSIVE', 'PPN_PB1', 0, 11, 10,
          0, true, 100, 'id-ID', true,
          10000, 10000, 10000, 1100, 10000, 11100, 0
        )
      `)
    })

    await expect(
      withClient(ownerClient, async (client) => {
        await client.query('BEGIN')
        try {
          await client.query("SELECT set_config('app.tenant_id', $1, true)", [f.tenantId])
          await client.query(`UPDATE sale SET ppn_rate = 12 WHERE id = $1::uuid`, [validSaleId])
          await client.query('COMMIT')
        } catch (err) {
          await client.query('ROLLBACK')
          throw err
        }
      }),
    ).rejects.toThrow(/sale dual tax rates are immutable snapshots/)

    // 5. sale_line tax_code='XXX' and tax_code='PB1' with taxable=false
    await withTenant(f.tenantId, async (tx) => {
      await expectDbError(
        tx.execute(sql`
          INSERT INTO sale_line (
            id, tenant_id, outlet_id, business_date, sale_id, line_no, line_kind, product_id, sku_id, uom_id, sku_code, item_name, uom_code,
            qty, conversion_factor, qty_base, unit_price, price_source, taxable, tax_code,
            line_gross, line_net
          ) VALUES (
            ${newTestId()}::uuid, ${f.tenantId}::uuid, ${f.outletA}::uuid, '2026-11-20', ${validSaleId}::uuid, 1, 'ITEM', ${f.menuProductId}::uuid, ${f.menuSkuId}::uuid, ${f.pcsUomId}::uuid, 'M1', 'Item', 'PCS',
            1, 1, 1, 10000, 'OUTLET', true, 'XXX', 10000, 10000
          )
        `),
        /ck_sale_line__tax_code/,
      )
    })

    await withTenant(f.tenantId, async (tx) => {
      await expectDbError(
        tx.execute(sql`
          INSERT INTO sale_line (
            id, tenant_id, outlet_id, business_date, sale_id, line_no, line_kind, product_id, sku_id, uom_id, sku_code, item_name, uom_code,
            qty, conversion_factor, qty_base, unit_price, price_source, taxable, tax_code,
            line_gross, line_net
          ) VALUES (
            ${newTestId()}::uuid, ${f.tenantId}::uuid, ${f.outletA}::uuid, '2026-11-20', ${validSaleId}::uuid, 2, 'ITEM', ${f.menuProductId}::uuid, ${f.menuSkuId}::uuid, ${f.pcsUomId}::uuid, 'M1', 'Item', 'PCS',
            1, 1, 1, 10000, 'OUTLET', false, 'PB1', 10000, 10000
          )
        `),
        /ck_sale_line__tax_code_taxable/,
      )
    })

    // 6. category tax_code='EXEMPT' succeeds, 'NONE' fails; product tax_code='EXEMPT' fails, 'PB1' succeeds
    const catId = newTestId()
    await masterTx(f.tenantId, async (c, v) => {
      await c.query(
        `INSERT INTO category (id, tenant_id, version, name, tax_code) VALUES ($1::uuid, $2::uuid, $3, 'Bebas Pajak', 'EXEMPT')`,
        [catId, f.tenantId, v],
      )
    })
    await expectDbError(
      masterTx(f.tenantId, async (c, v) => {
        await c.query(
          `INSERT INTO category (id, tenant_id, version, name, tax_code) VALUES ($1::uuid, $2::uuid, $3, 'Bad Cat', 'NONE')`,
          [newTestId(), f.tenantId, v],
        )
      }),
      /ck_category__tax_code/,
    )
    await masterTx(f.tenantId, async (c, v) => {
      await c.query(
        `UPDATE product SET tax_code = 'PB1', version = $1 WHERE id = $2::uuid`,
        [v, f.menuProductId],
      )
    })
    await expectDbError(
      masterTx(f.tenantId, async (c, v) => {
        await c.query(
          `UPDATE product SET tax_code = 'EXEMPT', version = $1 WHERE id = $2::uuid`,
          [v, f.menuProductId],
        )
      }),
      /ck_product__tax_code/,
    )
  })
})
