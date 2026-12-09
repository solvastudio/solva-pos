import {
  keepPreviousData,
  useQuery,
  type QueryKey,
  type UseQueryOptions,
  type UseQueryResult,
} from '@tanstack/react-query'

/**
 * `useQuery` that keeps showing the previous result while the query key changes (a filter or page
 * change). `busy` is true while that previous result is on screen and the new one is loading.
 */
export function useKeepPreviousQuery<
  TQueryFnData,
  TError = Error,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
>(
  options: UseQueryOptions<TQueryFnData, TError, TData, TQueryKey>,
): { query: UseQueryResult<TData, TError>; busy: boolean } {
  const query = useQuery({ ...options, placeholderData: keepPreviousData })
  return { query, busy: query.isPlaceholderData }
}
