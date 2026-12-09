import { describe, expect, it } from 'vitest'
import { formatSignedQty } from './card'

describe('formatSignedQty', () => {
  it('formats positive, negative, and zero deltas according to locale', () => {
    expect(formatSignedQty('1500', 'id-ID')).toBe('+1.500')
    expect(formatSignedQty('-2.5', 'id-ID')).toBe('−2,5')
    expect(formatSignedQty('0', 'id-ID')).toBe('0')
  })
})
