import { describe, expect, it } from 'vitest'
import { parseQty } from '~/lib/kernel'
import { stepReturnQty } from './return-qty-step'

describe('stepReturnQty', () => {
  const max = parseQty('5')

  it('decrements fractional drafts without float drift', () => {
    expect(stepReturnQty('2.3', -1, max)).toBe('1.3')
  })

  it('never goes below zero', () => {
    expect(stepReturnQty('0', -1, max)).toBe('0')
    expect(stepReturnQty('0.5', -1, max)).toBe('0')
  })

  it('clamps to the maximum', () => {
    expect(stepReturnQty('5', 1, max)).toBe('5')
    expect(stepReturnQty('4.5', 1, max)).toBe('5')
  })

  it('treats empty or invalid drafts as zero', () => {
    expect(stepReturnQty('', 1, max)).toBe('1')
    expect(stepReturnQty('abc', 1, max)).toBe('1')
  })
})
