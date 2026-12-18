import Dexie from 'dexie'
import { afterEach, describe, expect, it } from 'vitest'
import { closeTenantDb, openTenantDb } from '../db/solva-db'
import { tenantDbName } from '../locks/names'
import { setMeta } from './meta.repo'
import { flushUnknownBarcodes, recordUnknownBarcode } from './unknown-barcode.repo'

const T = '0192a000-0000-7000-8000-00000000b101'
const OUTLET = '0192a000-0000-7000-8000-00000000b102'

const SAMPLE_DEVICE = {
  device_id: 'dev-1',
  credential: 'cred-abc',
  credential_expires_at: '2027-01-01T00:00:00.000Z',
  tenant_id: T,
  slug: 'kopi-1',
  register_id: 'reg-1',
  outlet_id: OUTLET,
  register_type: 'CASHIER' as const,
}

afterEach(async () => {
  closeTenantDb(T)
  await Dexie.delete(tenantDbName(T))
})

describe('pos/data/unknown-barcode.repo', () => {
  it('merges GTIN forms and ignores whitespace or >64-char barcodes', async () => {
    const db = await openTenantDb(T)

    await recordUnknownBarcode(db, {
      barcode: '8991001000002',
      outletId: OUTLET,
      nowIso: '2026-12-03T08:00:00.000Z',
    })
    await recordUnknownBarcode(db, {
      barcode: '8991001000002',
      outletId: OUTLET,
      nowIso: '2026-12-03T08:01:00.000Z',
    })
    await recordUnknownBarcode(db, {
      barcode: '08991001000002',
      outletId: OUTLET,
      nowIso: '2026-12-03T08:02:00.000Z',
    })
    await recordUnknownBarcode(db, {
      barcode: '   ',
      outletId: OUTLET,
      nowIso: '2026-12-03T08:03:00.000Z',
    })
    await recordUnknownBarcode(db, {
      barcode: '9'.repeat(65),
      outletId: OUTLET,
      nowIso: '2026-12-03T08:04:00.000Z',
    })

    const rows = await db.unknown_barcode_local.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      barcode_key: '08991001000002',
      barcode: '08991001000002',
      count: 3,
    })
  })

  it('merges barcodes that differ only by letter case and keeps the latest spelling', async () => {
    const db = await openTenantDb(T)
    await recordUnknownBarcode(db, { barcode: 'Ab-9', outletId: OUTLET, nowIso: '2026-12-03T08:00:00.000Z' })
    await recordUnknownBarcode(db, { barcode: 'AB-9', outletId: OUTLET, nowIso: '2026-12-03T08:01:00.000Z' })

    const rows = await db.unknown_barcode_local.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ barcode_key: 'ab-9', barcode: 'AB-9', count: 2 })
  })

  it('caps distinct entries at 200 while still incrementing existing keys', async () => {
    const db = await openTenantDb(T)
    for (let i = 1; i <= 200; i += 1) {
      await recordUnknownBarcode(db, {
        barcode: `LOCAL-${i}`,
        outletId: OUTLET,
        nowIso: '2026-12-03T08:00:00.000Z',
      })
    }
    await recordUnknownBarcode(db, {
      barcode: 'LOCAL-201',
      outletId: OUTLET,
      nowIso: '2026-12-03T08:01:00.000Z',
    })
    await recordUnknownBarcode(db, {
      barcode: 'LOCAL-1',
      outletId: OUTLET,
      nowIso: '2026-12-03T08:02:00.000Z',
    })

    expect(await db.unknown_barcode_local.count()).toBe(200)
    expect((await db.unknown_barcode_local.get('local-1'))?.count).toBe(2)
  })

  it('opens the 24h window on first call, flushes after 24h or 50 waiting, and skips when not due', async () => {
    const db = await openTenantDb(T)
    await setMeta(db, 'device', SAMPLE_DEVICE)

    await recordUnknownBarcode(db, {
      barcode: '8991001000002',
      outletId: OUTLET,
      nowIso: '2026-12-03T00:00:00.000Z',
    })

    // First call only starts the 24-hour window
    const t0 = '2026-12-03T01:00:00.000Z'
    expect(await flushUnknownBarcodes(db, { nowIso: t0 })).toBe(false)
    expect(await db.outbox_command.toArray()).toHaveLength(0)

    // 1 hour later -> still waiting
    expect(await flushUnknownBarcodes(db, { nowIso: '2026-12-03T02:00:00.000Z' })).toBe(false)
    expect(await db.unknown_barcode_local.count()).toBe(1)

    // 24 hours later -> queues one command and clears local store
    const t24 = '2026-12-04T01:00:00.000Z'
    expect(await flushUnknownBarcodes(db, { nowIso: t24 })).toBe(true)
    expect(await db.unknown_barcode_local.count()).toBe(0)
    const pending = await db.outbox_command.toArray()
    expect(pending).toHaveLength(1)
    expect(pending[0]!.type).toBe('ReportUnknownBarcodes')
    expect(pending[0]!.payload).toEqual({
      entries: [{ barcode: '8991001000002', count: 1 }],
    })

    // Not due again with 3 items 1 hour after t24
    for (let i = 1; i <= 3; i += 1) {
      await recordUnknownBarcode(db, {
        barcode: `B-${i}`,
        outletId: OUTLET,
        nowIso: '2026-12-04T01:30:00.000Z',
      })
    }
    expect(await flushUnknownBarcodes(db, { nowIso: '2026-12-04T02:00:00.000Z' })).toBe(false)
    expect(await db.unknown_barcode_local.count()).toBe(3)

    // Reaching 50 waiting triggers immediate flush even 1 minute later
    for (let i = 4; i <= 50; i += 1) {
      await recordUnknownBarcode(db, {
        barcode: `B-${i}`,
        outletId: OUTLET,
        nowIso: '2026-12-04T02:00:30.000Z',
      })
    }
    expect(await flushUnknownBarcodes(db, { nowIso: '2026-12-04T02:01:00.000Z' })).toBe(true)
    expect(await db.unknown_barcode_local.count()).toBe(0)
    expect(await db.outbox_command.toArray()).toHaveLength(2)
  })
})
