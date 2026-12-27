import { businessTypeAllowsFnb, parseBusinessType, type BusinessType } from '~/lib/business-type'
import type { SolvaDb } from '../db/solva-db'
import { getMeta } from './meta.repo'
import { listUnfinishedCommands } from './outbox.repo'

/** Business type last pulled for this tenant; `BOTH` until the first pull has delivered it. */
export async function getBusinessType(db: SolvaDb): Promise<BusinessType> {
  const tenant = await getMeta(db, 'tenant')
  return parseBusinessType(tenant?.business_type)
}

/**
 * True while this device still holds F&B work that must stay reachable: an OPEN local bill, or bill
 * events the server has not taken. Once both are gone the Tables/Bills tabs may disappear.
 */
export async function hasLocalFnbWork(db: SolvaDb): Promise<boolean> {
  if ((await db.bill.where('status').equals('OPEN').count()) > 0) return true
  // The outbox is the record of what is still unsent; `bill.sync_status` is not updated on ACK.
  return (await listUnfinishedCommands(db)).some((cmd) => cmd.type === 'AppendBillEvents')
}

/** F&B screens stay available unless the tenant is RETAIL and nothing F&B is left on this device. */
export async function isFnbEnabled(db: SolvaDb): Promise<boolean> {
  if (businessTypeAllowsFnb(await getBusinessType(db))) return true
  return hasLocalFnbWork(db)
}
