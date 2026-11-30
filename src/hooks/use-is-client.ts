import { useEffect, useState } from 'react'

/** False during SSR and the first client render; true afterwards. Avoids time-zone hydration mismatches. */
export function useIsClient(): boolean {
  const [isClient, setIsClient] = useState(false)
  useEffect(() => setIsClient(true), [])
  return isClient
}
