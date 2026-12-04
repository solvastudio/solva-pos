import { describe, expect, it } from 'vitest'
import { buildCatalogSearchIndex, matchesCatalogQuery } from './catalog-search-index'
import type { SellCatalogItem } from './types'

const item = {
  product: { name: 'Es Teh Manis', code: 'ET01', search_tokens: ['teh', 'manis'] },
  skus: [{ id: 'sku-1', sku_code: 'ET01-L' }],
} as unknown as SellCatalogItem

describe('catalog search index', () => {
  const [entry] = buildCatalogSearchIndex([item])

  it('matches name, code, token and SKU code case-insensitively', () => {
    expect(matchesCatalogQuery(entry!, 'teh m')).toBe(true)
    expect(matchesCatalogQuery(entry!, 'et01')).toBe(true)
    expect(matchesCatalogQuery(entry!, 'manis')).toBe(true)
    expect(matchesCatalogQuery(entry!, 'et01-l')).toBe(true)
  })

  it('does not match unrelated queries', () => {
    expect(matchesCatalogQuery(entry!, 'kopi')).toBe(false)
  })

  it('treats an empty query as match-all', () => {
    expect(matchesCatalogQuery(entry!, '')).toBe(true)
  })

  it('matches barcode prefixes of 4+ digits only (FR-POS-017)', () => {
    const [bcEntry] = buildCatalogSearchIndex([item], new Map([['sku-1', ['8991001000002']]]))
    expect(matchesCatalogQuery(bcEntry!, '8991')).toBe(true)
    expect(matchesCatalogQuery(bcEntry!, '8991001000002')).toBe(true)
    expect(matchesCatalogQuery(bcEntry!, '899')).toBe(false)
    expect(matchesCatalogQuery(bcEntry!, '1000')).toBe(false)
  })
})
