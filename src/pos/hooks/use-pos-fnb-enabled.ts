import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { isFnbEnabled } from '../data/business-type.repo'
import type { SolvaDb } from '../db/solva-db'
import { getCachedBootPos } from './use-boot'

/**
 * Live answer to "should this device show Tables and Bills?". It is optimistic (true) until the
 * local database is open and the first answer arrives, so a BOTH or FNB tenant never sees a flicker.
 */
export function usePosFnbEnabled(tenantSlug: string): boolean {
  const [db, setDb] = useState<SolvaDb | null>(null)

  useEffect(() => {
    let cancelled = false
    void getCachedBootPos(tenantSlug)
      .then((boot) => {
        if (!cancelled && boot.kind === 'READY') setDb(boot.db)
      })
      .catch(() => {
        // Boot problems are reported by the route; keep the optimistic default here.
      })
    return () => {
      cancelled = true
    }
  }, [tenantSlug])

  const enabled = useLiveQuery(() => (db ? isFnbEnabled(db) : true), [db])
  return enabled ?? true
}
