export const NAV_COLLAPSED_COOKIE = 'admin_nav_collapsed'

const ONE_YEAR_SECONDS = 31_536_000

/** Reads the collapsed flag from a raw `Cookie` header (or `document.cookie`). */
export function parseNavCollapsed(cookieHeader: string | null | undefined): boolean {
  if (!cookieHeader) return false
  for (const part of cookieHeader.split(';')) {
    const [rawName, ...rest] = part.trim().split('=')
    if (rawName === NAV_COLLAPSED_COOKIE) {
      return rest.join('=') === '1'
    }
  }
  return false
}

/** Value for `document.cookie`; scoped to the tenant path like the session cookie. */
export function serializeNavCollapsed(collapsed: boolean, slug: string, secure: boolean): string {
  const path = `/${slug.trim().toLowerCase()}`
  return `${NAV_COLLAPSED_COOKIE}=${collapsed ? '1' : '0'}; Path=${path}; Max-Age=${ONE_YEAR_SECONDS}; SameSite=Lax${secure ? '; Secure' : ''}`
}
