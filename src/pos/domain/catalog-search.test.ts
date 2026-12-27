import { describe, expect, it } from 'vitest'
import { buildCatalogSearchIndex, matchesCatalogQuery, categoriesWithItems, categoryScope } from './catalog-search'

it('tabs skip categories with nothing to sell but keep the parent of one that has', () => {
  const cats = [
    { id: 'drink', parent_id: null },
    { id: 'coffee', parent_id: 'drink' },
    { id: 'raw', parent_id: null },
  ]
  expect(categoriesWithItems(cats, [{ product: { category_id: 'coffee' } }]).map((c) => c.id)).toEqual([
    'drink',
    'coffee',
  ])
})

it('a parent category covers its sub-categories only', () => {
  const cats = [
    { id: 'drink', parent_id: null },
    { id: 'coffee', parent_id: 'drink' },
    { id: 'food', parent_id: null },
  ]
  expect([...categoryScope(cats, 'drink')!]).toEqual(['drink', 'coffee'])
  expect([...categoryScope(cats, 'coffee')!]).toEqual(['coffee'])
  expect(categoryScope(cats, null)).toBeNull()
})
import type { ProductRecord, SkuRecord } from '~/pos/db/types'

const item = {
  product: { name: 'Es Teh Manis', code: 'ET01', search_tokens: ['teh', 'manis'] },
  skus: [{ id: 'sku-1', sku_code: 'ET01-L' }],
} as unknown as { product: ProductRecord; skus: SkuRecord[] }

describe('catalog search index', () => {
  const [entry] = buildCatalogSearchIndex([item])

  it('matches name, code, token and SKU code case-insensitively', () => {
    expect(matchesCatalogQuery(entry!, 'teh m')).toBe(true)
    expect(matchesCatalogQuery(entry!, 'et01')).toBe(true)
    expect(matchesCatalogQuery(entry!, 'manis')).toBe(true)
    expect(matchesCatalogQuery(entry!, 'et01-l')).toBe(true)
  })

  it('matches several words in any order, and only when all of them appear', () => {
    expect(matchesCatalogQuery(entry!, 'manis teh')).toBe(true)
    expect(matchesCatalogQuery(entry!, 'es  manis')).toBe(true)
    expect(matchesCatalogQuery(entry!, 'teh kopi')).toBe(false)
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
