import { useEffect, useState } from 'react'
import { notFound, useRouter } from '@tanstack/react-router'
import type { FetchQueryOptions, QueryClient, QueryKey } from '@tanstack/react-query'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import type { AdminPath } from '~/lib/admin-nav/access'
import { parseBack } from '~/lib/admin-nav/back'
import { parsePublicCode } from '~/lib/contracts/error-codes'
import type { StockFormWarning } from './stock-doc-types'

declare module '@tanstack/history' {
  interface HistoryState {
    /** Warnings of the draft that was just saved, carried to the edit page of that draft. */
    stockWarnings?: readonly StockFormWarning[]
  }
}

/**
 * True for the error a document read gives when the document does not exist, belongs to another
 * tenant, or the id is malformed: all three are `VALIDATION_FAILED` and are shown as "not found".
 */
export function isDocNotFound(error: unknown): boolean {
  return error instanceof Error && parsePublicCode(error.message)?.code === 'VALIDATION_FAILED'
}

/**
 * Route loader helper for a detail or edit page. Always reads fresh data (a document's status changes
 * when it is posted) and turns "not found" into the router's not-found page.
 */
export async function loadStockDoc<TData, TKey extends QueryKey>(
  queryClient: QueryClient,
  options: FetchQueryOptions<TData, Error, TData, TKey>,
): Promise<TData> {
  try {
    return await queryClient.fetchQuery({ ...options, staleTime: 0 })
  } catch (error) {
    if (isDocNotFound(error)) throw notFound()
    throw error
  }
}

/**
 * Warnings carried in the history state by the navigation that follows "Save draft" on a new document.
 * They are read once and then removed from the history entry, so a page refresh does not show them again.
 */
export function useStockWarnings(): readonly StockFormWarning[] {
  const router = useRouter()
  const [warnings] = useState(() => router.state.location.state.stockWarnings ?? [])
  useEffect(() => {
    if (warnings.length === 0) return
    const { href, state } = router.state.location
    router.history.replace(href, { ...state, stockWarnings: undefined })
    // Runs once: `warnings` is fixed at mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return warnings
}

/** Where "Back" and "Cancel" of a stock page lead: the validated `?back` target, else `fallback`. */
export function useStockBackTarget(back: string | undefined, fallback: AdminPath) {
  const { slug } = useCurrentTenant()
  const target = parseBack(back, slug)
  return { path: target?.path ?? fallback, search: target?.search }
}
