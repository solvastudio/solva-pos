import { describe, expect, it } from 'vitest'
import { isRecipeDraftDirty } from './recipe-draft'

const STORED = [
  { ingredientSkuId: 'a', qty: '15.0000' },
  { ingredientSkuId: 'b', qty: '2.0000' },
]

describe('isRecipeDraftDirty', () => {
  it('is clean while the recipe has not loaded', () => {
    expect(isRecipeDraftDirty([], undefined)).toBe(false)
  })

  it('is clean when the rows equal the stored items', () => {
    expect(isRecipeDraftDirty([...STORED], STORED)).toBe(false)
  })

  it('is dirty when a row is added, removed or changed', () => {
    expect(isRecipeDraftDirty([STORED[0]!], STORED)).toBe(true)
    expect(isRecipeDraftDirty([...STORED, { ingredientSkuId: 'c', qty: '1' }], STORED)).toBe(true)
    expect(isRecipeDraftDirty([STORED[0]!, { ingredientSkuId: 'b', qty: '3' }], STORED)).toBe(true)
  })
})
