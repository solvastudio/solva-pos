import { parsePublicCode } from '~/lib/contracts/error-codes'
import { tenantHref } from '~/lib/tenancy/tenant-href'

function publicCodeOf(error: unknown): string | null {
  return error instanceof Error ? (parsePublicCode(error.message.trim())?.code ?? null) : null
}

/** True when the error carries the public `FORBIDDEN#<ref>` code produced by `publicErrorMiddleware`. */
export function isForbiddenError(error: unknown): boolean {
  return publicCodeOf(error) === 'FORBIDDEN'
}

/** True when the error carries `FEATURE_DISABLED#<ref>`: the tenant's business type does not use the feature. */
export function isFeatureDisabledError(error: unknown): boolean {
  return publicCodeOf(error) === 'FEATURE_DISABLED'
}

export interface AdminForbiddenHandlerDeps {
  /** Current browser pathname, or an empty string outside the browser. */
  getPathname: () => string
  /** Client-side navigation to a full URL. */
  navigate: (href: string) => Promise<unknown>
}

const ADMIN_PATH = /^\/([^/]+)\/admin(?:\/|$)/

function isOn(rest: string, page: string): boolean {
  return rest === page || rest.startsWith(`${page}/`)
}

/**
 * Builds the global `onError` handler for the query cache. While a back-office page is open, a
 * forbidden query sends the member to the access denied page, and a `FEATURE_DISABLED` query to the
 * feature unavailable page.
 */
export function createAdminForbiddenHandler(deps: AdminForbiddenHandlerDeps) {
  let navigating = false

  return (error: unknown): void => {
    const featureDisabled = isFeatureDisabledError(error)
    if (navigating || (!featureDisabled && !isForbiddenError(error))) return

    const pathname = deps.getPathname()
    const match = ADMIN_PATH.exec(pathname)
    if (!match) return

    const slug = match[1]!
    const rest = pathname.slice(`/${slug}/admin`.length)
    if (isOn(rest, '/login') || isOn(rest, '/forbidden') || isOn(rest, '/unavailable')) return

    navigating = true
    const target = featureDisabled ? '/admin/unavailable' : '/admin/forbidden'
    void Promise.resolve(deps.navigate(tenantHref(slug, target))).finally(() => {
      navigating = false
    })
  }
}
