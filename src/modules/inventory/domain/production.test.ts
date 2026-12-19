import { describe, expect, it } from 'vitest'
import { parseQty, toMoney } from '~/lib/kernel'
import { productionUnitCost, scaleBomQty } from './production'

describe('scaleBomQty', () => {
  it('scales the V-90 BOM from 10 pcs to 8 pcs', () => {
    const std = parseQty('10')
    const out = parseQty('8')
    expect(scaleBomQty(parseQty('1000'), std, out)).toBe('800')
    expect(scaleBomQty(parseQty('200'), std, out)).toBe('160')
    expect(scaleBomQty(parseQty('100'), std, out)).toBe('80')
  })

  it('rounds half-up to 4 decimals', () => {
    expect(scaleBomQty(parseQty('1'), parseQty('3'), parseQty('1'))).toBe('0.3333')
    expect(scaleBomQty(parseQty('2'), parseQty('3'), parseQty('1'))).toBe('0.6667')
    expect(scaleBomQty(parseQty('0.0001'), parseQty('2'), parseQty('1'))).toBe('0.0001')
  })

  it('keeps the quantity when output equals the standard yield', () => {
    expect(scaleBomQty(parseQty('12.5'), parseQty('4'), parseQty('4'))).toBe('12.5')
  })
})

describe('productionUnitCost', () => {
  it('reproduces V-90: 24.000 over 8 pcs is 3.000', () => {
    expect(productionUnitCost(toMoney(24000), parseQty('8'))).toBe(3000)
  })

  it('rounds half-up for display', () => {
    expect(productionUnitCost(toMoney(10), parseQty('4'))).toBe(3)
    expect(productionUnitCost(toMoney(10), parseQty('3'))).toBe(3)
  })
})
