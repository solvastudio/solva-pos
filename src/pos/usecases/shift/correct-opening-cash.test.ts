import { afterEach, describe, expect, it } from 'vitest'
import { setMeta } from '../../data/meta.repo'
import { deleteTenantDbForTests, openTenantDb } from '../../db/solva-db'
import { correctOpeningCash } from './correct-opening-cash'
import { openShift } from './open-shift'
import { recordCashMovement } from './record-cash-movement'

const T1 = '0192a000-0000-7000-8000-00000000d101'
const OUT = '0192a000-0000-7000-8000-00000000d102'
const REG = '0192a000-0000-7000-8000-00000000d103'
const STAFF = '0192a000-0000-7000-8000-00000000d105'
const SUP = '0192a000-0000-7000-8000-00000000d106'

afterEach(async () => {
  await deleteTenantDbForTests(T1)
})

describe('pos/usecases/shift/correct-opening-cash (BR-SHF-015)', () => {
  it('queues the correction with its audit, and refuses once the shift has activity', async () => {
    const db = await openTenantDb(T1)
    await setMeta(db, 'device', {
      device_id: '0192a000-0000-7000-8000-00000000d104',
      credential: 'c',
      credential_expires_at: '2027-01-01T00:00:00.000Z',
      tenant_id: T1,
      slug: 'demo',
      register_id: REG,
      outlet_id: OUT,
      register_type: 'CASHIER',
    })
    await db.outlet.put({
      id: OUT,
      legal_entity_id: '0192a000-0000-7000-8000-00000000d107',
      code: 'OUT01',
      name: 'Outlet 01',
      timezone: 'Asia/Jakarta',
      day_cutoff_time: '04:00',
      price_tax_mode: 'EXCLUSIVE',
      deleted_at: null,
    })
    const now = () => Date.parse('2026-11-20T08:00:00.000Z')
    await openShift(db, { openingCash: 500_000, staffId: STAFF }, { nowMs: now })

    const input = { openingCash: 300_000, staffId: STAFF, approverId: SUP, reason: 'Typo' }
    const shift = await correctOpeningCash(db, input, { nowMs: now })
    expect(shift.opening_cash).toBe(300_000)

    const outbox = await db.outbox_command.toArray()
    const correction = outbox.find((c) => c.type === 'CorrectOpeningCash')!
    const audit = outbox.find((c) => c.type === 'AppendAudit')!
    expect((audit.payload as { entry: { action: string } }).entry.action).toBe('shift.opening_corrected')
    expect(audit.depends_on).toEqual([correction.id])

    await recordCashMovement(
      db,
      { direction: 'IN', amount: 1_000, reasonCode: 'TOPUP', reasonText: 'Float', staffId: STAFF },
      { nowMs: now },
    )
    await expect(correctOpeningCash(db, { ...input, openingCash: 200_000 }, { nowMs: now })).rejects.toMatchObject({
      code: 'HAS_ACTIVITY',
    })
  })
})
