import { useQuery } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useState } from 'react'
import { findProductsByNameFn, suggestProductCodeFn } from '~/functions/catalog/catalog-read.fn'
import { qk } from '~/queries/keys'

const NAME_DEBOUNCE_MS = 400

/** Value that follows `value` after it has stayed unchanged for `delayMs`. */
function useDebounced(value: string, delayMs: number): string {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs)
    return () => clearTimeout(timer)
  }, [value, delayMs])
  return debounced
}

export interface ProductCodeSuggestionOptions {
  tenantSlug: string
  /** New-product mode only; when false nothing is fetched and the code is never touched. */
  enabled: boolean
  name: string
  /** True once the user typed in the code field (and left it non-empty). */
  codeTouched: boolean
  setCode: (code: string) => void
}

/**
 * Keeps the code field filled with the server suggestion while the user has not typed a code (BR-CAT-049).
 * Returns `refresh` to fetch a fresh suggestion (used after a save was rejected because the code is taken).
 */
export function useProductCodeSuggestion(opts: ProductCodeSuggestionOptions): { refresh: () => void } {
  const { tenantSlug, enabled, name, codeTouched, setCode } = opts
  const debouncedName = useDebounced(name.trim(), NAME_DEBOUNCE_MS)
  const auto = enabled && !codeTouched

  const query = useQuery({
    queryKey: qk.productCodeSuggestion(tenantSlug, debouncedName),
    queryFn: () => suggestProductCodeFn({ data: { name: debouncedName } }),
    enabled: auto && debouncedName.length > 0,
    staleTime: 0,
    gcTime: 0,
    retry: 0,
  })

  const suggested = query.data?.code
  const nameEmpty = name.trim().length === 0
  // `setCode` may change identity between renders; the effect must only react to the inputs below.
  const applySuggestion = useEffectEvent(() => {
    if (nameEmpty) setCode('')
    else if (suggested !== undefined) setCode(suggested)
  })
  useEffect(() => {
    if (auto) applySuggestion()
  }, [auto, suggested, nameEmpty])

  return { refresh: () => void query.refetch() }
}

export interface ProductNameWarningOptions {
  tenantSlug: string
  name: string
  /** Edit mode: the product being edited, excluded from the match. */
  productId: string | null
  /** Edit mode: the stored name; no lookup while the name equals it. */
  storedName: string | null
}

/** Soft duplicate-name lookup (BR-CAT-050); returns null when there is nothing to warn about. */
export function useProductNameMatches(opts: ProductNameWarningOptions) {
  const { tenantSlug, name, productId, storedName } = opts
  const debouncedName = useDebounced(name.trim(), NAME_DEBOUNCE_MS)
  const changed = storedName === null || debouncedName !== storedName.trim()

  const query = useQuery({
    queryKey: qk.productNameMatches(tenantSlug, debouncedName, productId),
    queryFn: () =>
      findProductsByNameFn({
        data: { name: debouncedName, ...(productId ? { excludeProductId: productId } : {}) },
      }),
    enabled: debouncedName.length > 0 && changed,
    staleTime: 0,
    gcTime: 0,
    retry: 0,
  })

  const data = query.data
  return debouncedName.length > 0 && changed && data && data.total > 0 ? data : null
}
