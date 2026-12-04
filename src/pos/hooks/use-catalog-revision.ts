import { useEffect, useState } from 'react'
import { subscribeCatalogIndex } from '~/pos/db/catalog-index'
import type { SolvaDb } from '~/pos/db/solva-db'

/**
 * Counter that grows each time a sync pull has rebuilt the device catalog for this tenant and
 * outlet. Use it as an effect dependency to load catalog data again after master data changed.
 */
export function useCatalogRevision(db: SolvaDb | null, outletId: string | null): number {
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    if (!db || !outletId) return
    return subscribeCatalogIndex((event) => {
      if (event.tenantId === db.tenantId && event.outletId === outletId) {
        setRevision((r) => r + 1)
      }
    })
  }, [db, outletId])

  return revision
}
