import { describe, expect, it } from 'vitest'
import { returnStatusOf } from './return-status'

const lines = [
  { id: 'a', qty: '2' },
  { id: 'b', qty: '1' },
]

describe('returnStatusOf', () => {
  it('is null without any return, PARTIAL until every line is fully returned', () => {
    expect(returnStatusOf(lines, new Map())).toBeNull()
    expect(returnStatusOf(lines, new Map([['a', { qty: '2' }]]))).toBe('PARTIAL')
    expect(returnStatusOf(lines, new Map([['a', { qty: '2' }], ['b', { qty: '1' }]]))).toBe('FULL')
  })
})
