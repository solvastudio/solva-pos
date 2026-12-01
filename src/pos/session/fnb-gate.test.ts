import { isRedirect } from '@tanstack/react-router'
import { afterEach, describe, expect, it } from 'vitest'
import { setMeta } from '../data/meta.repo'
import { deleteTenantDbForTests, openTenantDb } from '../db/solva-db'
import type { BillRecord } from '../db/types'
import { fnbRouteGuard } from './fnb-gate'

const TENANT = '0192a000-0000-7000-8000-00000000c102'

afterEach(async () => {
  await deleteTenantDbForTests(TENANT)
})

type Db = Awaited<ReturnType<typeof openTenantDb>>

async function setType(db: Db, businessType: 'FNB' | 'RETAIL' | 'BOTH') {
  await setMeta(db, 'tenant', {
    id: TENANT,
    name: 'Acme Coffee',
    default_locale: 'id-ID',
    business_type: businessType,
  })
}

function ready(db: Db, registerType: 'CASHIER' | 'WAITER') {
  return { kind: 'READY', db, device: { register_type: registerType } }
}

async function run(context: unknown) {
  try {
    await fnbRouteGuard({ params: { tenant: 'ACME' }, context })
    return null
  } catch (error) {
    return error
  }
}

function target(error: unknown): string | null {
  return (error as { options?: { href?: string } }).options?.href ?? null
}

describe('pos/session/fnb-gate', () => {
  it('lets FNB and BOTH tenants through', async () => {
    const db = await openTenantDb(TENANT)
    for (const type of ['FNB', 'BOTH'] as const) {
      await setType(db, type)
      expect(await run({ bootResult: ready(db, 'CASHIER') })).toBeNull()
    }
  })

  it('sends a RETAIL cashier register to the Sell screen', async () => {
    const db = await openTenantDb(TENANT)
    await setType(db, 'RETAIL')

    const error = await run({ bootResult: ready(db, 'CASHIER') })
    expect(isRedirect(error)).toBe(true)
    expect(target(error)).toBe('/acme/pos/sell')
  })

  it('keeps the F&B screens reachable while a local bill is still OPEN', async () => {
    const db = await openTenantDb(TENANT)
    await setType(db, 'RETAIL')
    await db.bill.put({
      id: 'b1',
      status: 'OPEN',
      sync_status: 'SYNCED',
      table_id: 't1',
      business_date: '2026-11-25',
    } as unknown as BillRecord)

    expect(await run({ bootResult: ready(db, 'CASHIER') })).toBeNull()
  })

  it('never redirects a waiter register or an unready boot', async () => {
    const db = await openTenantDb(TENANT)
    await setType(db, 'RETAIL')

    expect(await run({ bootResult: ready(db, 'WAITER') })).toBeNull()
    expect(await run({ bootResult: { kind: 'NEEDS_PAIRING', reason: 'UNKNOWN_SLUG' } })).toBeNull()
    expect(await run({})).toBeNull()
  })
})
