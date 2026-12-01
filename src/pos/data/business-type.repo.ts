import { businessTypeAllowsFnb, parseBusinessType, type BusinessType } from '~/lib/business-type'
import type { SolvaDb } from '../db/solva-db'
import { getMeta } from './meta.repo'

/** Business type last pulled for this tenant; `BOTH` until the first pull has delivered it. */
export async function getBusinessType(db: SolvaDb): Promise<BusinessType> {
  const tenant = await getMeta(db, 'tenant')
  return parseBusinessType(tenant?.business_type)
}

/**
 * True while this device still holds F&B work that must stay reachable: an OPEN local bill, or a
 * bill whose events are not yet synced. Once both are gone the Tables/Bills tabs may disappear.
 */
export async function hasLocalFnbWork(db: SolvaDb): Promise<boolean> {
  if ((await db.bill.where('status').equals('OPEN').count()) > 0) return true
  // shortcut: full scan of the small local bill store, add an index only if it ever grows large.
  return (await db.bill.filter((b) => b.sync_status === 'PENDING').count()) > 0
}

/** F&B screens stay available unless the tenant is RETAIL and nothing F&B is left on this device. */
export async function isFnbEnabled(db: SolvaDb): Promise<boolean> {
  if (businessTypeAllowsFnb(await getBusinessType(db))) return true
  return hasLocalFnbWork(db)
}
