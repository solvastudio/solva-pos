import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import {
  createCategory,
  updateCategory,
  updateProduct,
} from '~/modules/catalog/public'
import type { BillEventEnvelopeV2 } from '~/modules/fnb/shared'
import { forceCloseShift } from '~/modules/shift/public'
import { processPush } from '~/modules/sync/public'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools, withTenant } from '~/server/db'
import { newTestId, setupFnbTenant } from './helpers/fnb'
import { masterTx } from './helpers/master'

describe('catalog dual tax, category inheritance, audit, and operation guard (Phase 15)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })

  afterAll(async () => {
    await closePools()
  })

  it('enforces categoryTaxRequired under PPN_PB1, guards tax changes when in operation, and audits taxCode', async () => {
    const f = await setupFnbTenant('cat-dt')
    await forceCloseShift(f.actor, {
      shiftId: f.cashierShiftId,
      countedCash: 200_000,
      reasonText: 'Close initial shift before catalog tax edits',
    })

    // 1. Create & clear category taxCode when no PPN_PB1 outlet exists
    const cat = await createCategory(f.catalogActor, { name: 'Minuman', taxCode: 'PB1' })
    expect(cat.taxCode).toBe('PB1')

    const cleared = await updateCategory(f.catalogActor, { id: cat.id, taxCode: null })
    expect(cleared.taxCode).toBeNull()

    // Audit recorded taxCode change
    await withTenant(f.tenantId, async (tx) => {
      const audits = await tx.execute<Record<string, unknown>>(sql`
        SELECT * FROM audit_log
        WHERE tenant_id = ${f.tenantId}::uuid AND entity_id = ${cat.id} AND action = 'category.updated'
        ORDER BY occurred_at DESC LIMIT 1
      `)
      expect(JSON.stringify(audits.rows[0])).toContain('taxCode')
    })

    // 2. Enable PPN_PB1 on outletA -> top-level category requires taxCode
    await masterTx(f.tenantId, async (c, v) => {
      await c.query(
        `UPDATE outlet SET tax_profile = 'PPN_PB1', version = $1 WHERE id = $2::uuid`,
        [v, f.outletA],
      )
    })

    await expect(createCategory(f.catalogActor, { name: 'Tanpa Pajak' })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.catalog.categoryTaxRequired',
    })

    const rootExempt = await createCategory(f.catalogActor, { name: 'Sembako', taxCode: 'EXEMPT' })
    expect(rootExempt.taxCode).toBe('EXEMPT')

    // Child category may omit taxCode (inherits from parent)
    const childInherit = await createCategory(f.catalogActor, {
      name: 'Beras',
      parentId: rootExempt.id,
    })
    expect(childInherit.taxCode).toBeNull()

    // Clearing taxCode on top-level under PPN_PB1 is rejected
    await expect(
      updateCategory(f.catalogActor, { id: rootExempt.id, taxCode: null }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.catalog.categoryTaxRequired',
    })

    // 3. Open a bill -> operation guard blocks taxCode/taxable changes, allows name change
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
      payload: { table_id: f.tableA1Id, bill_ref: 'M01-0001' },
      created_at_device: '2026-11-20T10:00:00.000Z',
      clock_offset_ms: 0,
      occurred_at: '2026-11-20T10:00:00.000Z',
      business_date: '2026-11-20',
      schema_version: 2,
    }
    const pushRes = await processPush(
      f.waiterDev,
      {
        sent_at_device: '2026-11-20T10:00:00.000Z',
        clock_offset_ms: 0,
        commands: [
          {
            id: newTestId(),
            type: 'AppendBillEvents',
            schema_version: 2,
            device_seq: 1,
            created_at_device: '2026-11-20T10:00:00.000Z',
            depends_on: [],
            payload: { bill_id: billId, events: [ev1] },
          },
        ],
      },
      { schemaVersion: 2, appVersion: 'v1.6.0', syncProtocol: 1, requestRef: `req-${newTestId()}` },
    )
    expect(pushRes.results[0]!.outcome).toBe('ACK')

    await expect(
      updateCategory(f.catalogActor, { id: rootExempt.id, taxCode: 'PPN' }),
    ).rejects.toMatchObject({
      code: 'OUTLET_IN_OPERATION',
      message: 'admin.settings.tenantInOperation',
    })

    await expect(
      updateProduct(f.catalogActor, { id: f.menuProductId, taxable: false }),
    ).rejects.toMatchObject({
      code: 'OUTLET_IN_OPERATION',
      message: 'admin.settings.tenantInOperation',
    })

    const renamed = await updateProduct(f.catalogActor, {
      id: f.menuProductId,
      name: 'Nasi Goreng Spesial',
    })
    expect(renamed.name).toBe('Nasi Goreng Spesial')
  })
})
