import { sql } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import { listSuppliers } from '~/modules/inventory/public'
import { closePools, withTenant } from '~/server/db'
import { setupInventoryTenant } from './helpers/inventory'

const idGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const b = new Uint32Array(1)
    globalThis.crypto.getRandomValues(b)
    return b[0]!
  },
})

async function expectCheckViolation(p: Promise<unknown>, pattern: RegExp): Promise<void> {
  try {
    await p
    expect.unreachable(`Expected DB error matching ${pattern}`)
  } catch (err) {
    const e = err as { code?: string; message?: string; cause?: { code?: string; message?: string } }
    const code = e.cause?.code ?? e.code
    const msg = `${e.cause?.message ?? ''} ${e.message ?? ''}`
    expect(code).toBe('23514')
    expect(msg).toMatch(pattern)
  }
}

describe('GR PPN & supplier PKP schema constraints and guards', () => {
  afterAll(async () => {
    await closePools()
  })

  it('enforces supplier PKP, GR PKP/PPN checks, posted trigger guards, and line_value_input >= 0', async () => {
    const t = await setupInventoryTenant('gr-ppn-schema')
    const sysSupplier = (await listSuppliers(t.actor)).find((s) => s.isSystem)!

    // 1. System supplier cannot be PKP
    await expectCheckViolation(
      withTenant(t.tenantId, (tx) =>
        tx.execute(sql`UPDATE supplier SET is_pkp = true WHERE tenant_id = ${t.tenantId}::uuid AND id = ${sysSupplier.id}::uuid`),
      ),
      /ck_supplier__system_not_pkp/,
    )

    // 2. POSTED GR with supplier_is_pkp = NULL is rejected
    const grNullPkp = idGen.newId()
    await expectCheckViolation(
      withTenant(t.tenantId, (tx) =>
        tx.execute(sql`
          INSERT INTO goods_receipt (
            id, tenant_id, outlet_id, supplier_id, doc_no, status, business_date,
            supplier_ref, is_pkp, supplier_is_pkp, posted_at, posted_by, created_by
          ) VALUES (
            ${grNullPkp}::uuid, ${t.tenantId}::uuid, ${t.outletA}::uuid, ${sysSupplier.id}::uuid,
            'GR-OUT01-1226-0001', 'POSTED', '2026-12-01',
            'FAK-1', false, NULL, now(), ${t.actorUserId}::uuid, ${t.actorUserId}::uuid
          )
        `),
      ),
      /ck_goods_receipt__supplier_pkp_posted/,
    )

    // 3a. Non-PKP supplier GR cannot carry ppn_amount > 0
    await expectCheckViolation(
      withTenant(t.tenantId, (tx) =>
        tx.execute(sql`
          INSERT INTO goods_receipt (
            id, tenant_id, outlet_id, supplier_id, doc_no, status, business_date,
            supplier_is_pkp, ppn_amount, created_by
          ) VALUES (
            ${idGen.newId()}::uuid, ${t.tenantId}::uuid, ${t.outletA}::uuid, ${sysSupplier.id}::uuid,
            'DRAFT-PPN-1', 'DRAFT', '2026-12-01',
            false, 1000, ${t.actorUserId}::uuid
          )
        `),
      ),
      /ck_goods_receipt__supplier_pkp_ppn/,
    )

    // 3b. Non-PKP supplier GR cannot have prices_include_ppn = true
    await expectCheckViolation(
      withTenant(t.tenantId, (tx) =>
        tx.execute(sql`
          INSERT INTO goods_receipt (
            id, tenant_id, outlet_id, supplier_id, doc_no, status, business_date,
            supplier_is_pkp, prices_include_ppn, created_by
          ) VALUES (
            ${idGen.newId()}::uuid, ${t.tenantId}::uuid, ${t.outletA}::uuid, ${sysSupplier.id}::uuid,
            'DRAFT-PPN-2', 'DRAFT', '2026-12-01',
            false, true, ${t.actorUserId}::uuid
          )
        `),
      ),
      /ck_goods_receipt__supplier_pkp_ppn/,
    )

    // 4. POSTED GR locks supplier_is_pkp and prices_include_ppn via trigger guard
    const postedGrId = idGen.newId()
    await withTenant(t.tenantId, (tx) =>
      tx.execute(sql`
        INSERT INTO goods_receipt (
          id, tenant_id, outlet_id, supplier_id, doc_no, status, business_date,
          supplier_ref, is_pkp, supplier_is_pkp, prices_include_ppn, posted_at, posted_by, created_by
        ) VALUES (
          ${postedGrId}::uuid, ${t.tenantId}::uuid, ${t.outletA}::uuid, ${sysSupplier.id}::uuid,
          'GR-OUT01-1226-0002', 'POSTED', '2026-12-01',
          'FAK-2', true, true, true, now(), ${t.actorUserId}::uuid, ${t.actorUserId}::uuid
        )
      `),
    )

    await expectCheckViolation(
      withTenant(t.tenantId, (tx) =>
        tx.execute(sql`
          UPDATE goods_receipt SET prices_include_ppn = false
          WHERE tenant_id = ${t.tenantId}::uuid AND id = ${postedGrId}::uuid
        `),
      ),
      /immutable/,
    )
    await expectCheckViolation(
      withTenant(t.tenantId, (tx) =>
        tx.execute(sql`
          UPDATE goods_receipt SET supplier_is_pkp = false
          WHERE tenant_id = ${t.tenantId}::uuid AND id = ${postedGrId}::uuid
        `),
      ),
      /immutable/,
    )

    // 5. Negative line_value_input is rejected
    const draftGrId = idGen.newId()
    await withTenant(t.tenantId, (tx) =>
      tx.execute(sql`
        INSERT INTO goods_receipt (
          id, tenant_id, outlet_id, supplier_id, doc_no, status, business_date, created_by
        ) VALUES (
          ${draftGrId}::uuid, ${t.tenantId}::uuid, ${t.outletA}::uuid, ${sysSupplier.id}::uuid,
          'DRAFT-PPN-3', 'DRAFT', '2026-12-01', ${t.actorUserId}::uuid
        )
      `),
    )
    await expectCheckViolation(
      withTenant(t.tenantId, (tx) =>
        tx.execute(sql`
          INSERT INTO goods_receipt_line (
            id, tenant_id, goods_receipt_id, line_no, sku_id, uom_id,
            qty, conversion_factor, qty_base, line_value, line_net, line_value_input
          ) VALUES (
            ${idGen.newId()}::uuid, ${t.tenantId}::uuid, ${draftGrId}::uuid, 1, ${t.skuA}::uuid, ${t.pcsUomId}::uuid,
            1, 1, 1, 1000, 1000, -1
          )
        `),
      ),
      /ck_goods_receipt_line__line_value_input/,
    )
  })
})
