import { describe, expect, it } from 'vitest'
import { buildCatalogExportUrl, catalogExportFileName } from './catalog-export'

describe('catalog-export helpers (BR-CAT-041)', () => {
  it('includes trimmed filter params in export URL', () => {
    expect(
      buildCatalogExportUrl('acme', 'price', { q: ' kopi ', categoryId: 'c1', type: 'RETAIL' }),
    ).toBe('/acme/admin/api/catalog-export?kind=price&q=kopi&categoryId=c1&type=RETAIL')
  })

  it('passes the sellable filter through', () => {
    expect(buildCatalogExportUrl('acme', 'catalog', { sellable: 'NO' })).toBe(
      '/acme/admin/api/catalog-export?kind=catalog&sellable=NO',
    )
  })

  it('includes only kind when filter is empty', () => {
    expect(buildCatalogExportUrl('acme', 'catalog', {})).toBe(
      '/acme/admin/api/catalog-export?kind=catalog',
    )
  })

  it('sets template=1 when requested', () => {
    expect(buildCatalogExportUrl('acme', 'availability', {}, true)).toBe(
      '/acme/admin/api/catalog-export?kind=availability&template=1',
    )
  })

  it('formats solva-<stem>-<slug>-<YYYYMMDD>.csv filename in local timezone', () => {
    expect(catalogExportFileName('uom', 'acme', new Date(2026, 11, 5))).toBe(
      'solva-uoms-acme-20261205.csv',
    )
  })
})
