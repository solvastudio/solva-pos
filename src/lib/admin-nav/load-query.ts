import type { EnsureQueryDataOptions, QueryClient, QueryKey } from '@tanstack/react-query'

export type LoaderCause = 'enter' | 'stay' | 'preload'

/**
 * Loader helper for pages whose search params change often (filters, pages, cursors).
 * - `enter`/`preload`: waits for the data, so SSR and the page skeleton work.
 * - `stay` (same route, only the search changed): starts the fetch in the background and returns at once,
 *   so the router keeps the current content on screen while the component shows its previous data.
 */
export function loadQuery<TData, TKey extends QueryKey>(
  queryClient: QueryClient,
  options: EnsureQueryDataOptions<TData, Error, TData, TKey>,
  cause: LoaderCause,
): Promise<unknown> {
  if (cause === 'stay') {
    void queryClient.prefetchQuery(options)
    return Promise.resolve()
  }
  return queryClient.ensureQueryData(options)
}
