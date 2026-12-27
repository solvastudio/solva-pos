import { useEffect, useMemo, useState } from 'react'
import { usePhoneLayout } from '~/hooks/use-layout'
import { matchesCatalogQuery, type CatalogSearchEntry } from '~/pos/domain/catalog-search'
import type { SellCatalogItem } from './types'

/** State of the full-screen search of the phone layout, which looks through every category. */
export function useFullSearch(searchIndex: readonly CatalogSearchEntry<SellCatalogItem>[]) {
  const phone = usePhoneLayout()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')

  // The dialog exists only on phones: a wider layout must not leave it open behind the screen.
  useEffect(() => {
    if (!phone) setOpen(false)
  }, [phone])

  const results = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return []
    return searchIndex.filter((entry) => matchesCatalogQuery(entry, q)).map((entry) => entry.item)
  }, [searchIndex, query])

  return { phone, open, setOpen, query, setQuery, results }
}
