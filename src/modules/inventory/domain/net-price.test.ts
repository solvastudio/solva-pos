import { describe, expect, it } from 'vitest'
import { toMoney } from '~/lib/kernel'
import { netOfTax } from './net-price'

describe('inventory/net-price', () => {
  it('removes an included tax', () => {
    expect(netOfTax(toMoney(11100), '11')).toBe(10000)
    expect(netOfTax(toMoney(11000), '10.0000')).toBe(10000)
    expect(netOfTax(toMoney(1000), '11')).toBe(901)
  })
})
