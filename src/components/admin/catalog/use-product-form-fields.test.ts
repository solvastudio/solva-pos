import { describe, expect, it } from 'vitest'
import { parseDraftAttributes } from './use-product-form-fields'

describe('parseDraftAttributes', () => {
  it('trims names and values and drops empty values', () => {
    expect(parseDraftAttributes([{ id: 'a1', name: ' Size ', valuesRaw: 'S, M ,,L ' }])).toEqual([
      { id: 'a1', name: 'Size', values: ['S', 'M', 'L'] },
    ])
  })

  it('drops attributes without a name or without any value', () => {
    expect(
      parseDraftAttributes([
        { id: 'a1', name: '   ', valuesRaw: 'Red' },
        { id: 'a2', name: 'Color', valuesRaw: ' , ' },
        { id: 'a3', name: 'Fit', valuesRaw: 'Slim' },
      ]),
    ).toEqual([{ id: 'a3', name: 'Fit', values: ['Slim'] }])
  })
})
