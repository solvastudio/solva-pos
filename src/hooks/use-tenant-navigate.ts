import { useNavigate } from '@tanstack/react-router'

/**
 * Typed imperative navigation below `/$tenant`. Pass an absolute `to` such as
 * `'/$tenant/admin/settings'`; `params.tenant` is inherited from the current route.
 */
export function useTenantNavigate() {
  return useNavigate({ from: '/$tenant' })
}
