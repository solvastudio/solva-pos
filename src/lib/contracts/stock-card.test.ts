import { describe, expect, it } from 'vitest'
import { stockCardQuerySchema } from './inventory'

const IDS = {
  outletId: '0190f5a0-0000-7000-8000-00000000000a',
  skuId: '0190f5a0-0000-7000-8000-00000000000b',
}

describe('stockCardQuerySchema', () => {
  it('accepts a query without dates', () => {
    const parsed = stockCardQuerySchema.parse(IDS)
    expect(parsed.from).toBeUndefined()
    expect(parsed.to).toBeUndefined()
  })

  it('accepts both dates', () => {
    expect(stockCardQuerySchema.parse({ ...IDS, from: '2026-11-01', to: '2026-11-07' }).to).toBe('2026-11-07')
  })

  it('rejects only one date', () => {
    expect(() => stockCardQuerySchema.parse({ ...IDS, from: '2026-11-01' })).toThrow()
    expect(() => stockCardQuerySchema.parse({ ...IDS, to: '2026-11-01' })).toThrow()
  })
})
