import { describe, expect, it } from 'vitest'
import { groupBy } from './group-by'

describe('groupBy', () => {
  it('keeps key and item order and maps values', () => {
    const rows = [{ k: 'b', n: 1 }, { k: 'a', n: 2 }, { k: 'b', n: 3 }]
    expect([...groupBy(rows, (r) => r.k, (r) => r.n)]).toEqual([['b', [1, 3]], ['a', [2]]])
    expect(groupBy(rows, (r) => r.k).get('a')).toEqual([rows[1]])
  })
})
