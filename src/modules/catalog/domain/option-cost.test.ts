import { describe, expect, it } from 'vitest'
import { estimateOptionCost } from './option-cost'

const EGG = 'egg'
const SUGAR = 'sugar'
const RECIPE = [{ ingredientSkuId: SUGAR, qty: '5' }]

describe('estimateOptionCost', () => {
  it('adds ingredient cost for an ADD option and computes the margin', () => {
    const r = estimateOptionCost({
      priceDelta: 3000,
      ingredients: [{ ingredientSkuId: EGG, adjustType: 'ADD', qty: '1' }],
      baseRecipe: RECIPE,
      unitCosts: new Map([[EGG, 2500]]),
    })
    expect(r).toEqual({ costDelta: 2500, margin: 500 })
  })

  it('reports a negative margin when the cost exceeds the price delta', () => {
    const r = estimateOptionCost({
      priceDelta: 1000,
      ingredients: [{ ingredientSkuId: EGG, adjustType: 'ADD', qty: '1' }],
      baseRecipe: RECIPE,
      unitCosts: new Map([[EGG, 2500]]),
    })
    expect(r.margin).toBe(-1500)
  })

  it('treats REMOVE and REDUCE as savings against the base recipe, capped by the recipe amount', () => {
    const unitCosts = new Map([[SUGAR, 20]])
    expect(
      estimateOptionCost({
        priceDelta: 0,
        ingredients: [{ ingredientSkuId: SUGAR, adjustType: 'REMOVE', qty: null }],
        baseRecipe: RECIPE,
        unitCosts,
      }),
    ).toEqual({ costDelta: -100, margin: 100 })
    expect(
      estimateOptionCost({
        priceDelta: 0,
        ingredients: [{ ingredientSkuId: SUGAR, adjustType: 'REDUCE', qty: '8' }],
        baseRecipe: RECIPE,
        unitCosts,
      }),
    ).toEqual({ costDelta: -100, margin: 100 })
  })

  it('returns nulls when a changed ingredient has no known cost', () => {
    expect(
      estimateOptionCost({
        priceDelta: 3000,
        ingredients: [{ ingredientSkuId: EGG, adjustType: 'ADD', qty: '1' }],
        baseRecipe: RECIPE,
        unitCosts: new Map(),
      }),
    ).toEqual({ costDelta: null, margin: null })
  })

  it('ignores ingredients whose consumption does not change, even without a known cost', () => {
    expect(
      estimateOptionCost({
        priceDelta: 500,
        ingredients: [{ ingredientSkuId: EGG, adjustType: 'REDUCE', qty: '1' }],
        baseRecipe: RECIPE,
        unitCosts: new Map(),
      }),
    ).toEqual({ costDelta: 0, margin: 500 })
  })

  it('returns zero cost and the price delta for an option without ingredients', () => {
    expect(
      estimateOptionCost({ priceDelta: 2000, ingredients: [], baseRecipe: [], unitCosts: new Map() }),
    ).toEqual({ costDelta: 0, margin: 2000 })
  })

  it('rounds the cost half-up to whole rupiah', () => {
    const r = estimateOptionCost({
      priceDelta: 0,
      ingredients: [{ ingredientSkuId: EGG, adjustType: 'ADD', qty: '0.3333' }],
      baseRecipe: [],
      unitCosts: new Map([[EGG, 10]]),
    })
    expect(r.costDelta).toBe(3)
  })
})
