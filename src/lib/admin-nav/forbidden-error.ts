import { parsePublicCode } from '~/lib/contracts/error-codes'
import { tenantHref } from '~/lib/tenancy/tenant-href'

/** True when the error carries the public `FORBIDDEN#<ref>` code produced by `publicErrorMiddleware`. */
export function isForbiddenError(error: unknown): boolean {
  return error instanceof Error && parsePublicCode(error.message.trim())?.code === 'FORBIDDEN'
}

export interface AdminForbiddenHandlerDeps {
  /** Current browser pathname, or an empty string outside the browser. */
  getPathname: () => string
  /** Client-side navigation to a full URL. */
  navigate: (href: string) => Promise<unknown>
}

const ADMIN_PATH = /^\/([^/]+)\/admin(?:\/|$)/

/**
 * Builds the global `onError` handler for the query cache. A forbidden server response to a
 * query while a back-office page is open sends the member to the access denied page.
 */
export function createAdminForbiddenHandler(deps: AdminForbiddenHandlerDeps) {
  let navigating = false

  return (error: unknown): void => {
    if (navigating || !isForbiddenError(error)) return

    const pathname = deps.getPathname()
    const match = ADMIN_PATH.exec(pathname)
    if (!match) return

    const slug = match[1]!
    const rest = pathname.slice(`/${slug}/admin`.length)
    const onLogin = rest === '/login' || rest.startsWith('/login/')
    const onForbidden = rest === '/forbidden' || rest.startsWith('/forbidden/')
    if (onLogin || onForbidden) return

    navigating = true
    void Promise.resolve(deps.navigate(tenantHref(slug, '/admin/forbidden'))).finally(() => {
      navigating = false
    })
  }
}
