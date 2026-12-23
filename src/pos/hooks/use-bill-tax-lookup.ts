import { useEffect, useState } from 'react'
import { loadBillTaxLookup } from '../data/bill-tax.repo'
import type { SolvaDb } from '../db/solva-db'
import type { BillTaxLookup } from '../domain/bill-tax'
import { useCatalogRevision } from './use-catalog-revision'
import { reportLoadFailure } from '~/pos/state/load-failure'

/**
 * Loads the product-to-tax lookup from Dexie and refreshes whenever the local catalog updates.
 */
export function useBillTaxLookup(db: SolvaDb | null, outletId: string | null = null): BillTaxLookup | undefined {
  const revision = useCatalogRevision(db, outletId)
  const [lookup, setLookup] = useState<BillTaxLookup | undefined>(undefined)

  useEffect(() => {
    if (!db) {
      setLookup(undefined)
      return
    }
    let cancelled = false
    void loadBillTaxLookup(db).then((next) => {
      if (!cancelled) setLookup(() => next)
    })
      .catch((err: unknown) => {
        if (!cancelled) reportLoadFailure(err)
      })
    return () => {
      cancelled = true
    }
  }, [db, revision])

  return lookup
}
