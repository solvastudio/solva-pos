import { describe, expect, it } from 'vitest'
import { parseQty, toMoney } from '~/lib/kernel'
import { effectiveCostOf, remainingOfGrLine, splitFifoSemu } from './fifo-semu'

const q = (s: string) => parseQty(s)
const m = (n: number) => toMoney(n)

describe('inventory/fifo-semu (BR-HPP-009, BR-HPP-012)', () => {
  it('V-58: remaining = clamp(110 − 50, 0, 100) = 60; +10000 → stock 6000, gone 4000', () => {
    const rem = remainingOfGrLine(q('110'), q('50'), q('100'))
    expect(rem).toBe(q('60'))
    expect(splitFifoSemu(m(10000), rem, q('100'))).toEqual({ inStock: 6000, gone: 4000 })
  })

  it('V-62: negative balance → remaining 0 → everything is gone', () => {
    const rem = remainingOfGrLine(q('-5'), q('0'), q('10'))
    expect(rem).toBe(q('0'))
    expect(splitFifoSemu(m(2000), rem, q('10'))).toEqual({ inStock: 0, gone: 2000 })
  })

  it('V-59 value part: −100000 with remaining 14 of 20 → stock −70000, gone −30000', () => {
    expect(splitFifoSemu(m(-100000), q('14'), q('20'))).toEqual({ inStock: -70000, gone: -30000 })
  })

  it('remaining is capped at the net qty of the line', () => {
    expect(remainingOfGrLine(q('500'), q('0'), q('100'))).toBe(q('100'))
  })

  it('effective cost: V-61 R(110000 × 20 / 100) = 22000; whole qty returns the whole net cost', () => {
    const s = { netQtyBase: q('100'), netCostValue: m(110000), netPpn: m(11000) }
    expect(effectiveCostOf(s, q('20'))).toBe(22000)
    expect(effectiveCostOf(s, q('100'))).toBe(110000)
  })
})
