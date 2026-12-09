export interface SearchOnlyKey {
  slug: string
  pathname: string
}

/**
 * Remembers the result of the last successful `beforeLoad` together with the tenant slug and pathname
 * it was computed for. A later navigation to the same slug and pathname (only the search changed) may
 * reuse it; any other pathname must recompute. Browser only: server module state is shared by requests.
 */
export interface SearchOnlyMemory<T> {
  remember(key: SearchOnlyKey, value: T): void
  /** The remembered value when slug and pathname both match, otherwise `null`. */
  recall(key: SearchOnlyKey): T | null
  clear(): void
}

function normalize(key: SearchOnlyKey): SearchOnlyKey {
  return { slug: key.slug.trim().toLowerCase(), pathname: key.pathname }
}

export function createSearchOnlyMemory<T>(): SearchOnlyMemory<T> {
  let last: { key: SearchOnlyKey; value: T } | null = null
  return {
    remember(key, value) {
      last = { key: normalize(key), value }
    },
    recall(key) {
      if (!last) return null
      const wanted = normalize(key)
      return last.key.slug === wanted.slug && last.key.pathname === wanted.pathname
        ? last.value
        : null
    },
    clear() {
      last = null
    },
  }
}
