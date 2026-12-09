import { useTenantNavigate } from '~/hooks/use-tenant-navigate'
import type { AdminPath } from '~/lib/admin-nav/access'

export interface StockDocNavigateOptions {
  readonly search?: Record<string, string | number | boolean | undefined>
  readonly replace?: boolean
  /** Pass true after a successful save so the unsaved-changes dialog does not appear. */
  readonly ignoreBlocker?: boolean
  /** History state of the new entry (read back with `useStockWarnings`). */
  readonly state?: Record<string, unknown>
}

/**
 * Imperative navigation to a stock document page below the tenant slug. The path is built from data
 * (document type and id), so the router cannot type-check it; `tests/arch` checks that every
 * document type has its route files.
 */
export function useStockDocNavigate() {
  const navigate = useTenantNavigate()
  // shortcut: `to` is a runtime string, so the router's literal-route typing is bypassed here only.
  return (path: AdminPath, options: StockDocNavigateOptions = {}) =>
    navigate({
      to: `/$tenant${path}` as never,
      search: options.search as never,
      replace: options.replace,
      ignoreBlocker: options.ignoreBlocker,
      state: options.state as never,
    })
}
