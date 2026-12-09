import { describe, expect, it } from 'vitest'
import { canonicalSearchString } from '~/lib/admin-nav/canonical-search'
import { stockCardSearchSchema, stockOverviewSearchSchema } from './stock'

describe('stockOverviewSearchSchema', () => {
  it('defaults both filters to ALL', () => {
    expect(stockOverviewSearchSchema.parse({})).toEqual({ scope: 'ALL', availability: 'ALL' })
  })

  it('keeps known values', () => {
    expect(
      stockOverviewSearchSchema.parse({ scope: 'NEGATIVE', availability: 'UNAVAILABLE' }),
    ).toEqual({ scope: 'NEGATIVE', availability: 'UNAVAILABLE' })
  })

  it('falls back to ALL for unknown or non-string values', () => {
    expect(stockOverviewSearchSchema.parse({ scope: 'x', availability: 5 })).toEqual({
      scope: 'ALL',
      availability: 'ALL',
    })
  })

  it('is idempotent through the canonical query string', () => {
    const defaults = stockOverviewSearchSchema.parse({})
    const parsed = stockOverviewSearchSchema.parse({ scope: 'IN_TRANSIT', junk: '1' })
    const qs = canonicalSearchString(parsed, defaults)
    expect(qs).toBe('scope=IN_TRANSIT')
    expect(stockOverviewSearchSchema.parse(Object.fromEntries(new URLSearchParams(qs)))).toEqual(parsed)
  })
})

describe('stockCardSearchSchema', () => {
  const OUTLET = '0190f5a0-0000-7000-8000-00000000000a'
  const SKU = '0190f5a0-0000-7000-8000-00000000000b'

  it('requires outletId and skuId', () => {
    expect(() => stockCardSearchSchema.parse({})).toThrow()
    expect(() => stockCardSearchSchema.parse({ outletId: OUTLET })).toThrow()
  })

  it('defaults page to 0 and leaves the range empty', () => {
    expect(stockCardSearchSchema.parse({ outletId: OUTLET, skuId: SKU })).toMatchObject({
      outletId: OUTLET,
      skuId: SKU,
      page: 0,
      from: undefined,
      to: undefined,
    })
  })

  it('reads page from a string and falls back to 0 when invalid', () => {
    expect(stockCardSearchSchema.parse({ outletId: OUTLET, skuId: SKU, page: '3' }).page).toBe(3)
    expect(stockCardSearchSchema.parse({ outletId: OUTLET, skuId: SKU, page: '-1' }).page).toBe(0)
    expect(stockCardSearchSchema.parse({ outletId: OUTLET, skuId: SKU, page: 'x' }).page).toBe(0)
  })

  it('drops an unusable range and keeps a usable one', () => {
    expect(
      stockCardSearchSchema.parse({ outletId: OUTLET, skuId: SKU, from: '2026-11-01' }).from,
    ).toBeUndefined()
    expect(
      stockCardSearchSchema.parse({ outletId: OUTLET, skuId: SKU, from: '2026-11-01', to: '2026-11-07' }),
    ).toMatchObject({ from: '2026-11-01', to: '2026-11-07' })
  })

  it('is idempotent through the canonical query string', () => {
    const defaults = { page: 0 }
    const parsed = stockCardSearchSchema.parse({ outletId: OUTLET, skuId: SKU, page: '2', junk: 'x' })
    const qs = canonicalSearchString(parsed, defaults)
    expect(qs).toBe(`outletId=${OUTLET}&skuId=${SKU}&page=2`)
    expect(stockCardSearchSchema.parse(Object.fromEntries(new URLSearchParams(qs)))).toEqual(parsed)
  })
})
