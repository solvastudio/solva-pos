import Dexie from 'dexie'
import { afterEach, describe, expect, it } from 'vitest'
import type { BillRecord } from '../db/types'
import { closeTenantDb, openTenantDb } from '../db/solva-db'
import { tenantDbName } from '../locks/names'
import { applyMasterRows } from './master.repo'
import { getBusinessType, hasLocalFnbWork, isFnbEnabled } from './business-type.repo'

const TENANT = '0192a000-0000-7000-8000-00000000c101'

afterEach(async () => {
  closeTenantDb(TENANT)
  await Dexie.delete(tenantDbName(TENANT))
})

async function pullTenant(
  db: Awaited<ReturnType<typeof openTenantDb>>,
  businessType: string | undefined,
) {
  await db.transaction('rw', db.meta, async (tx) => {
    await applyMasterRows(tx, [
      {
        entity: 'tenant',
        op: 'upsert',
        id: TENANT,
        payload: {
          name: 'Acme Coffee',
          default_locale: 'id-ID',
          ...(businessType === undefined ? {} : { business_type: businessType }),
        },
      },
    ])
  })
}

function bill(id: string, status: BillRecord['status'], syncStatus?: 'PENDING' | 'SYNCED') {
  return {
    id,
    status,
    sync_status: syncStatus,
    table_id: 't1',
    business_date: '2026-11-25',
  } as unknown as BillRecord
}

describe('pos/data/business-type.repo', () => {
  it('defaults to BOTH until a type was pulled, then stores the pulled type', async () => {
    const db = await openTenantDb(TENANT)
    expect(await getBusinessType(db)).toBe('BOTH')

    await pullTenant(db, 'RETAIL')
    expect(await getBusinessType(db)).toBe('RETAIL')

    await pullTenant(db, 'weird')
    expect(await getBusinessType(db)).toBe('BOTH')
    await pullTenant(db, undefined)
    expect(await getBusinessType(db)).toBe('BOTH')
  })

  it('keeps F&B enabled for FNB and BOTH tenants whatever the local bills are', async () => {
    const db = await openTenantDb(TENANT)
    expect(await isFnbEnabled(db)).toBe(true)
    await pullTenant(db, 'FNB')
    expect(await isFnbEnabled(db)).toBe(true)
  })

  it('disables F&B for a RETAIL tenant with no local F&B work', async () => {
    const db = await openTenantDb(TENANT)
    await pullTenant(db, 'RETAIL')
    await db.bill.bulkPut([bill('b1', 'PAID', 'SYNCED'), bill('b2', 'CANCELED', 'SYNCED')])

    expect(await hasLocalFnbWork(db)).toBe(false)
    expect(await isFnbEnabled(db)).toBe(false)
  })

  it('keeps F&B reachable on a RETAIL tenant while a local bill is OPEN', async () => {
    const db = await openTenantDb(TENANT)
    await pullTenant(db, 'RETAIL')
    await db.bill.put(bill('b1', 'OPEN', 'SYNCED'))

    expect(await hasLocalFnbWork(db)).toBe(true)
    expect(await isFnbEnabled(db)).toBe(true)

    await db.bill.put(bill('b1', 'PAID', 'SYNCED'))
    expect(await isFnbEnabled(db)).toBe(false)
  })

  it('keeps F&B reachable on a RETAIL tenant while a closed bill is not yet synced', async () => {
    const db = await openTenantDb(TENANT)
    await pullTenant(db, 'RETAIL')
    await db.bill.put(bill('b1', 'PAID', 'PENDING'))

    expect(await isFnbEnabled(db)).toBe(true)

    await db.bill.put(bill('b1', 'PAID', 'SYNCED'))
    expect(await isFnbEnabled(db)).toBe(false)
  })
})
