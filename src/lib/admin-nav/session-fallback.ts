import { isNotFound, isRedirect } from '@tanstack/react-router'

/** Remembers the last session that was fetched successfully (browser only). */
export interface LastSessionCache<T extends { tenantSlug: string }> {
  remember(session: T): void
  /** Last session of the same tenant, or `null`; another tenant's session is never returned. */
  recall(slug: string): T | null
  clear(): void
}

export function createLastSessionCache<T extends { tenantSlug: string }>(): LastSessionCache<T> {
  let last: T | null = null
  return {
    remember(session) {
      last = session
    },
    recall(slug) {
      const wanted = slug.trim().toLowerCase()
      return last && last.tenantSlug.trim().toLowerCase() === wanted ? last : null
    },
    clear() {
      last = null
    },
  }
}

export interface ResolveSessionDeps<T extends { tenantSlug: string }> {
  slug: string
  /** Must be `false` on the server: server module state is shared by every request. */
  isBrowser: boolean
  fetchSession: () => Promise<T | null>
  cache: LastSessionCache<T>
  /** Refreshes browser-held fields (for example UI cookies) of a remembered session before it is reused. */
  refreshStale?: (remembered: T) => T
}

export interface ResolvedSession<T> {
  session: T | null
  /** True when the refresh failed and the last known session of this tenant is reused. */
  stale: boolean
}

/**
 * Fetches the session; in the browser a failed refresh falls back to the last known session of the
 * same tenant. Router redirects and not-found throws are never swallowed.
 */
export async function resolveAdminSession<T extends { tenantSlug: string }>(
  deps: ResolveSessionDeps<T>,
): Promise<ResolvedSession<T>> {
  try {
    const session = await deps.fetchSession()
    if (deps.isBrowser) {
      if (session) deps.cache.remember(session)
      else deps.cache.clear()
    }
    return { session, stale: false }
  } catch (error) {
    if (!deps.isBrowser || isRedirect(error) || isNotFound(error)) throw error
    const fallback = deps.cache.recall(deps.slug)
    if (!fallback) throw error
    return { session: deps.refreshStale ? deps.refreshStale(fallback) : fallback, stale: true }
  }
}
