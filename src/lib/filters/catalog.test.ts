import { describe, expect, it } from 'vitest'
import {
  availabilityMatrixSearchSchema,
  priceMatrixSearchSchema,
  productListSearchSchema,
} from './catalog'

describe('lib/filters/catalog', () => {
  it('normalizes empty query strings, invalid pages, and booleans safely', () => {
    expect(
      productListSearchSchema.parse({
        q: '   ',
        categoryId: '',
        type: 'UNKNOWN',
        sellable: 'MAYBE',
        sort: 'price',
        dir: 'sideways',
        page: '0',
      }),
    ).toEqual({
      q: undefined,
      categoryId: undefined,
      type: 'ALL',
      sellable: 'ALL',
      sort: 'NONE',
      dir: 'asc',
      page: 1,
    })

    const catId = '01950000-0000-7000-8000-000000000001'
    expect(
      productListSearchSchema.parse({
        q: 'kopi',
        categoryId: catId,
        type: 'MENU_FNB',
        sellable: 'NO',
        sort: 'skus',
        dir: 'desc',
        page: '3',
      }),
    ).toEqual({
      q: 'kopi',
      categoryId: catId,
      type: 'MENU_FNB',
      sellable: 'NO',
      sort: 'skus',
      dir: 'desc',
      page: 3,
    })

    expect(priceMatrixSearchSchema.parse({ onlyMissing: 'true', page: '2' })).toEqual({
      q: undefined,
      categoryId: undefined,
      onlyMissing: true,
      page: 2,
    })

    expect(availabilityMatrixSearchSchema.parse({ onlyExceptions: '1', page: 4 })).toEqual({
      q: undefined,
      categoryId: undefined,
      onlyExceptions: true,
      page: 4,
    })
  })

  it('keeps numeric-looking search text as a string (barcodes)', () => {
    expect(productListSearchSchema.parse({ q: '8991234567890' }).q).toBe('8991234567890')
    expect(priceMatrixSearchSchema.parse({ q: '0123' }).q).toBe('0123')
    expect(availabilityMatrixSearchSchema.parse({ q: '8991234567890' }).q).toBe('8991234567890')
  })

  it('parses string flags and pages written by the string-only serializer', () => {
    expect(priceMatrixSearchSchema.parse({ onlyMissing: 'true', page: '3' })).toMatchObject({
      onlyMissing: true,
      page: 3,
    })
    expect(availabilityMatrixSearchSchema.parse({ onlyExceptions: 'true' }).onlyExceptions).toBe(true)
  })
})
