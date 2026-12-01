import { redirect } from '@tanstack/react-router'
import type { BootResult } from '../boot/boot'
import { isWaiterRegister } from './nav'

/**
 * `beforeLoad` for the F&B routes (tables, bills, bill detail, split, merge). On a RETAIL tenant
 * with no local F&B work left, the page does not exist: go to the Sell screen instead.
 * `context` is the parent `/pos` route context, which carries `bootResult`.
 */
export async function fnbRouteGuard({
  params,
  context,
}: {
  params: { tenant: string }
  context: unknown
}): Promise<void> {
  const bootResult = (context as { bootResult?: BootResult }).bootResult
  if (!bootResult || bootResult.kind !== 'READY') return
  // A waiter device has no Sell screen to fall back to, so it always keeps its F&B screens.
  if (isWaiterRegister(bootResult.device.register_type)) return
  // Dynamic on purpose: route files sit in the initial POS bundle, the Dexie repo must not.
  const { isFnbEnabled } = await import('../data/business-type.repo')
  if (await isFnbEnabled(bootResult.db)) return
  throw redirect({ href: `/${params.tenant.trim().toLowerCase()}/pos/sell` })
}
