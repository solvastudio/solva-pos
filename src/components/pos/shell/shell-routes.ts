import type { PosNavKey } from '~/pos/session/nav'

export interface ShellRoute {
  activeNav: PosNavKey
  /** Sync-now button in the top bar. */
  sync: boolean
  /** Lock button in the top bar. */
  lock: boolean
  /** Task screen: the user is in the middle of one job (no bottom nav on phones). */
  task: boolean
  /** The screen has its own heading, so the top bar is hidden on phones. */
  hideHeaderOnPhone: boolean
}

function screen(activeNav: PosNavKey, overrides: Partial<ShellRoute> = {}): ShellRoute {
  return { activeNav, sync: true, lock: true, task: false, hideHeaderOnPhone: false, ...overrides }
}

/** Every /pos route that renders inside the workspace shell. */
export const SHELL_ROUTES: Readonly<Record<string, ShellRoute>> = {
  '/$tenant/pos/sell': screen('sell', { sync: false }),
  '/$tenant/pos/pay': screen('sell', { sync: false, lock: false, task: true, hideHeaderOnPhone: true }),
  '/$tenant/pos/done/$saleId': screen('sell', { sync: false, lock: false }),
  '/$tenant/pos/tables': screen('tables'),
  '/$tenant/pos/bills': screen('bills'),
  '/$tenant/pos/bill/$billId': screen('tables'),
  '/$tenant/pos/bill/$billId_/split': screen('tables', { task: true }),
  '/$tenant/pos/bill/$billId_/merge': screen('tables', { task: true }),
  '/$tenant/pos/history/': screen('history'),
  '/$tenant/pos/history/$saleId': screen('history'),
  '/$tenant/pos/return/$saleId': screen('history', { task: true }),
  '/$tenant/pos/shift/': screen('shift'),
  '/$tenant/pos/shift/open': screen('shift', { task: true }),
  '/$tenant/pos/shift/close': screen('shift', { task: true }),
  '/$tenant/pos/cash': screen('shift'),
  '/$tenant/pos/more': screen('more'),
  '/$tenant/pos/settings': screen('more'),
  '/$tenant/pos/queue': screen('more'),
}

/** /pos routes that render on their own, without the workspace shell. */
export const PLAIN_ROUTES: readonly string[] = [
  '/$tenant/pos',
  '/$tenant/pos/',
  '/$tenant/pos/$',
  '/$tenant/pos/_dev/argon-bench',
  '/$tenant/pos/login',
  '/$tenant/pos/manifest.webmanifest',
  '/$tenant/pos/pair',
  '/$tenant/pos/system',
]

export function shellRouteFor(routeId: string | undefined, payingBill: boolean): ShellRoute | null {
  const route = routeId ? SHELL_ROUTES[routeId] : undefined
  if (!route) return null
  if (routeId === '/$tenant/pos/pay' && payingBill) return { ...route, activeNav: 'tables' }
  return route
}
