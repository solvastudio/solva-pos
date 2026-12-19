import { describe, expect, it } from 'vitest'
import { countReduceExceedingSkus } from './modifier-warnings'

const SUGAR = 'sugar'
const MILK = 'milk'

describe('countReduceExceedingSkus', () => {
  const recipes = new Map<string, ReadonlyMap<string, string>>([
    ['sku-a', new Map([[SUGAR, '5']])],
    ['sku-b', new Map([[SUGAR, '10']])],
    ['sku-c', new Map([[MILK, '100']])],
  ])

  it('counts SKUs whose recipe amount is smaller than the REDUCE', () => {
    expect(countReduceExceedingSkus([{ ingredientSkuId: SUGAR, qty: '8' }], ['sku-a', 'sku-b'], recipes)).toBe(1)
  })

  it('does not count equal amounts', () => {
    expect(countReduceExceedingSkus([{ ingredientSkuId: SUGAR, qty: '5.0000' }], ['sku-a'], recipes)).toBe(0)
  })

  it('counts a recipe that lacks the ingredient (treated as 0)', () => {
    expect(countReduceExceedingSkus([{ ingredientSkuId: SUGAR, qty: '1' }], ['sku-c'], recipes)).toBe(1)
  })

  it('skips SKUs without a recipe', () => {
    expect(countReduceExceedingSkus([{ ingredientSkuId: SUGAR, qty: '99' }], ['sku-none'], recipes)).toBe(0)
  })

  it('counts a SKU once even when several rows exceed', () => {
    expect(
      countReduceExceedingSkus(
        [
          { ingredientSkuId: SUGAR, qty: '8' },
          { ingredientSkuId: MILK, qty: '500' },
        ],
        ['sku-a', 'sku-c'],
        recipes,
      ),
    ).toBe(2)
  })

  it('returns 0 for an option without REDUCE rows', () => {
    expect(countReduceExceedingSkus([], ['sku-a'], recipes)).toBe(0)
  })
})
