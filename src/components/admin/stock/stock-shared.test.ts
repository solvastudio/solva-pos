import { describe, expect, it } from 'vitest'
import {
  addDaysIso,
  addOneScanQty,
  defaultStockDocFilter,
  scanMatchesUnit,
  skuSelectOptions,
  stockDocStatusLabel,
  toStockDocListQuery,
} from './stock-shared'

describe('skuSelectOptions', () => {
  const active = [{ skuId: 'a', skuCode: 'A1', productName: 'Apple' }]
  const saved = { skuId: 'old', skuCode: 'OLD', productName: 'Old Item', uomCode: 'pcs' }

  it('adds the saved SKU of a draft line when it is no longer active', () => {
    expect(skuSelectOptions(active, { skuId: 'old', savedSku: saved })).toEqual([
      { value: 'a', label: 'A1 — Apple' },
      { value: 'old', label: 'OLD — Old Item' },
    ])
  })
  it('does not add the saved SKU once the line points elsewhere or the SKU is still active', () => {
    expect(skuSelectOptions(active, { skuId: '', savedSku: saved })).toHaveLength(1)
    expect(skuSelectOptions(active, { skuId: 'a', savedSku: saved })).toHaveLength(1)
    expect(skuSelectOptions(active, { skuId: 'a', savedSku: { ...saved, skuId: 'a' } })).toHaveLength(1)
  })
})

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

describe('stock doc filter helpers (BR-STK-046)', () => {
  it('adds calendar days across month and leap-year boundaries without TZ drift', () => {
    expect(addDaysIso('2026-03-01', -1)).toBe('2026-02-28')
    expect(addDaysIso('2028-03-01', -1)).toBe('2028-02-29')
  })

  it('builds a 30-day default filter and converts to clean server query', () => {
    const def = defaultStockDocFilter('2026-12-08')
    expect(def).toEqual({
      q: '',
      status: '',
      outletId: '',
      supplierId: '',
      dateFrom: '2026-11-09',
      dateTo: '2026-12-08',
      page: 1,
    })
    const q = toStockDocListQuery({ ...def, q: '  susu ' })
    expect(q.q).toBe('susu')
    expect('status' in q).toBe(false)
  })
})
