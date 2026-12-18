import { describe, expect, it } from 'vitest'
import {
  addOneScanQty,
  formatSkuLabel,
  scanMatchesUnit,
  stockDocStatusLabel,
} from './stock-shared'

describe('addOneScanQty (BR-CAT-034)', () => {
  it('starts an empty quantity at one', () => {
    expect(addOneScanQty('')).toBe('1')
  })
  it('adds one to a typed quantity', () => {
    expect(addOneScanQty('3')).toBe('4')
    expect(addOneScanQty('0.5')).toBe('1.5')
  })
  it('returns null for text that is not a quantity', () => {
    expect(addOneScanQty('abc')).toBeNull()
  })
})

describe('scanMatchesUnit (BR-CAT-034)', () => {
  const base = { uomId: 'u-pcs', isBase: true }
  const box = { uomId: 'u-dus', isBase: false }
  it('treats a hand-picked line (no unit yet) as the base unit', () => {
    expect(scanMatchesUnit('', base)).toBe(true)
    expect(scanMatchesUnit('', box)).toBe(false)
  })
  it('matches a scanned unit only by its id', () => {
    expect(scanMatchesUnit('u-dus', box)).toBe(true)
    expect(scanMatchesUnit('u-pcs', box)).toBe(false)
  })
})

describe('stockDocStatusLabel', () => {
  it('translates known statuses and falls back on unknown codes', () => {
    expect(stockDocStatusLabel((k) => k, 'POSTED')).toBe('admin.stock.status.POSTED')
    expect(stockDocStatusLabel((k) => k, 'WEIRD')).toBe('WEIRD')
  })
})

describe('formatSkuLabel', () => {
  it('shows code, product name, and the variant when there is one', () => {
    expect(formatSkuLabel({ skuCode: 'KMJ-1', productName: 'Kemeja' })).toBe('KMJ-1 — Kemeja')
    expect(formatSkuLabel({ skuCode: 'KMJ-1', productName: 'Kemeja', variantLabel: 'L / Abu' })).toBe(
      'KMJ-1 — Kemeja (L / Abu)',
    )
    expect(formatSkuLabel({ skuCode: 'KMJ-1', productName: 'Kemeja', variantLabel: null })).toBe('KMJ-1 — Kemeja')
  })
})
