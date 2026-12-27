import { afterEach, describe, expect, it } from 'vitest'
import { deleteTenantDbForTests, openTenantDb } from '../db/solva-db'
import { isShiftStaleNow } from './use-shift-stale'

const T1 = '0192a000-0000-7000-8000-00000000d001'

afterEach(async () => {
  await deleteTenantDbForTests(T1)
})

describe('pos/hooks/use-shift-stale (BR-SHF-014)', () => {
  it('respects outlet timezone and day cutoff time', async () => {
    const db = await openTenantDb(T1)
    const shift = { business_date: '2026-12-27' }
    const outlet = { timezone: 'Asia/Jakarta', day_cutoff_time: '04:00' }

    // 2026-12-28 02:00 WIB = 2026-12-27 19:00 UTC -> still 2026-12-27
    expect(await isShiftStaleNow(db, shift, outlet, Date.parse('2026-12-27T19:00:00.000Z'))).toBe(false)
    // 2026-12-28 05:00 WIB = 2026-12-27 22:00 UTC -> now 2026-12-28
    expect(await isShiftStaleNow(db, shift, outlet, Date.parse('2026-12-27T22:00:00.000Z'))).toBe(true)
  })
})
