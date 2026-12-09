import { describe, expect, it } from 'vitest'
import {
  hasActiveStockDocFilters,
  nextListSearch,
  stockDocCopySearchSchema,
  stockDocListQueryOf,
  stockDocListSearchSchema,
  stockDocNewSearchSchema,
  stockDocPrefillSearchSchema,
} from './stock-docs'

const UUID = '00000000-0000-4000-8000-000000000031'

describe('stockDocListSearchSchema', () => {
  it('uses defaults for an empty search', () => {
    expect(stockDocListSearchSchema.parse({})).toEqual({
      q: undefined,
      status: undefined,
      supplierId: undefined,
      from: undefined,
      to: undefined,
      page: 1,
      back: undefined,
    })
  })

  it('keeps valid values and reads a numeric-looking search as text', () => {
    const parsed = stockDocListSearchSchema.parse({
      q: ' 8991234567890 ',
      status: 'POSTED',
      supplierId: UUID,
      from: '2026-11-01',
      to: '2026-11-30',
      page: '3',
    })
    expect(parsed).toMatchObject({
      q: '8991234567890',
      status: 'POSTED',
      supplierId: UUID,
      from: '2026-11-01',
      to: '2026-11-30',
      page: 3,
    })
  })

  it('drops invalid values', () => {
    const parsed = stockDocListSearchSchema.parse({
      q: 'x'.repeat(101),
      status: 'NOPE',
      supplierId: 'not-a-uuid',
      page: '0',
    })
    expect(parsed).toMatchObject({ q: undefined, status: undefined, supplierId: undefined, page: 1 })
  })

  it('drops both dates when only one is given or the range is unusable', () => {
    expect(stockDocListSearchSchema.parse({ from: '2026-11-01' })).toMatchObject({
      from: undefined,
      to: undefined,
    })
    expect(stockDocListSearchSchema.parse({ from: '2026-11-09', to: '2026-11-01' })).toMatchObject({
      from: undefined,
      to: undefined,
    })
  })
})

describe('stockDocCopySearchSchema', () => {
  it('accepts a uuid copyFrom and ignores anything else', () => {
    expect(stockDocCopySearchSchema.parse({ copyFrom: UUID }).copyFrom).toBe(UUID)
    expect(stockDocCopySearchSchema.parse({ copyFrom: 'abc' }).copyFrom).toBeUndefined()
  })
})

describe('stockDocPrefillSearchSchema', () => {
  it('accepts a uuid goodsReceiptId and ignores anything else', () => {
    expect(stockDocPrefillSearchSchema.parse({ goodsReceiptId: UUID }).goodsReceiptId).toBe(UUID)
    expect(stockDocPrefillSearchSchema.parse({ goodsReceiptId: 'x' }).goodsReceiptId).toBeUndefined()
  })
})

describe('stockDocNewSearchSchema', () => {
  it('reads copyFrom and goodsReceiptId independently', () => {
    expect(stockDocNewSearchSchema.parse({ copyFrom: UUID, goodsReceiptId: UUID })).toMatchObject({
      copyFrom: UUID,
      goodsReceiptId: UUID,
    })
    const empty = stockDocNewSearchSchema.parse({})
    expect(empty.copyFrom).toBeUndefined()
    expect(empty.goodsReceiptId).toBeUndefined()
  })
})

describe('nextListSearch', () => {
  const base = stockDocListSearchSchema.parse({ q: 'abc', page: '4', back: '/acme/admin/stock' })

  it('returns to the first page for a filter change and keeps back', () => {
    expect(nextListSearch(base, { status: 'DRAFT' })).toEqual({
      q: 'abc',
      status: 'DRAFT',
      supplierId: undefined,
      from: undefined,
      to: undefined,
      page: undefined,
      back: '/acme/admin/stock',
    })
  })

  it('clears a key that is present with undefined', () => {
    expect(nextListSearch(base, { q: undefined }).q).toBeUndefined()
  })

  it('writes a page above 1 and never page 1', () => {
    expect(nextListSearch(base, { page: 5 }).page).toBe(5)
    expect(nextListSearch(base, { page: 1 }).page).toBeUndefined()
  })
})

describe('stockDocListQueryOf', () => {
  it('builds the server query and sends dates only as a pair', () => {
    const search = stockDocListSearchSchema.parse({ q: 'abc', from: '2026-11-01', to: '2026-11-30' })
    expect(stockDocListQueryOf(search, 'o1')).toEqual({
      q: 'abc',
      outletId: 'o1',
      dateFrom: '2026-11-01',
      dateTo: '2026-11-30',
      page: 1,
    })
    expect(stockDocListQueryOf(stockDocListSearchSchema.parse({}), '')).toEqual({ page: 1 })
  })
})

describe('hasActiveStockDocFilters', () => {
  it('is true when any filter or the outlet is set', () => {
    expect(hasActiveStockDocFilters(stockDocListSearchSchema.parse({}), '')).toBe(false)
    expect(hasActiveStockDocFilters(stockDocListSearchSchema.parse({ q: 'a' }), '')).toBe(true)
    expect(hasActiveStockDocFilters(stockDocListSearchSchema.parse({}), 'o1')).toBe(true)
  })
})
