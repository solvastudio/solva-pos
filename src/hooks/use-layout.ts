import { useCallback, useSyncExternalStore } from 'react'

/** Must stay identical to the `compact` and `phone` variants in src/styles/app.css. */
export const COMPACT_QUERY = '(width >= 37.5rem) and (width < 64rem) and (device-height <= 31.25rem)'
export const PHONE_QUERY = `(width < 48rem), ${COMPACT_QUERY}`

function canMatch(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
}

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!canMatch()) return () => undefined
      const list = window.matchMedia(query)
      list.addEventListener('change', onChange)
      return () => list.removeEventListener('change', onChange)
    },
    [query],
  )
  return useSyncExternalStore(
    subscribe,
    () => canMatch() && window.matchMedia(query).matches,
    () => false,
  )
}

export function usePhoneLayout(): boolean {
  return useMediaQuery(PHONE_QUERY)
}
