import { describe, expect, it } from 'vitest'
import { parseQty, toMoney } from '~/lib/kernel'
import { deviationPct, exceedsThreshold, formatPct, formatUnitPrice } from './price-deviation'

describe('inventory/domain/price-deviation', () => {
  it('computes V-57 percentage deviations and half-up formatting', () => {
    const next = { value: toMoney(240000), qty: parseQty('24') }
    const last = { value: toMoney(410400), qty: parseQty('60') }
    const avg = { value: toMoney(470389), qty: parseQty('72') }

    const pctLast = deviationPct(next, last)!
    expect(formatPct(pctLast)).toBe('46.2')
    expect(exceedsThreshold(pctLast, 30)).toBe(true)
    expect(exceedsThreshold(pctLast, 50)).toBe(false)

    const pctAvg = deviationPct(next, avg)!
    expect(formatPct(pctAvg)).toBe('53.1')
    expect(exceedsThreshold(pctAvg, 50)).toBe(true)

    expect(formatUnitPrice(last)).toBe('6840')
    expect(formatUnitPrice(avg)).toBe('6533.18')
  })

  it('returns null when comparator qty or value is <= 0 and requires strictly greater than threshold', () => {
    expect(deviationPct({ value: toMoney(100), qty: parseQty('1') }, { value: toMoney(0), qty: parseQty('1') })).toBeNull()
    expect(deviationPct({ value: toMoney(100), qty: parseQty('1') }, { value: toMoney(100), qty: parseQty('0') })).toBeNull()

    const exact = deviationPct({ value: toMoney(130), qty: parseQty('1') }, { value: toMoney(100), qty: parseQty('1') })!
    expect(exceedsThreshold(exact, 30)).toBe(false)
  })
})
