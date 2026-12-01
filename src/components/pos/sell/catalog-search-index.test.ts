import { describe, expect, it } from 'vitest'
import { buildCatalogSearchIndex, matchesCatalogQuery } from './catalog-search-index'
import type { SellCatalogItem } from './types'

const item = {
  product: { name: 'Es Teh Manis', code: 'ET01', search_tokens: ['teh', 'manis'] },
  skus: [{ sku_code: 'ET01-L' }],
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
})
