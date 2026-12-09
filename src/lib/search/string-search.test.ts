import { describe, expect, it } from 'vitest'
import { parseStringSearch, stringifyStringSearch } from './string-search'

describe('parseStringSearch', () => {
  it('keeps numeric-looking values as strings', () => {
    expect(parseStringSearch('?q=8991234567890')).toEqual({ q: '8991234567890' })
  })

  it('keeps leading zeros', () => {
    expect(parseStringSearch('?q=0123')).toEqual({ q: '0123' })
  })

  it('keeps boolean-looking values as strings', () => {
    expect(parseStringSearch('?a=true&b=false')).toEqual({ a: 'true', b: 'false' })
  })

  it('accepts input without a leading question mark', () => {
    expect(parseStringSearch('a=1&b=2')).toEqual({ a: '1', b: '2' })
  })

  it('returns an empty record for an empty string', () => {
    expect(parseStringSearch('')).toEqual({})
    expect(parseStringSearch('?')).toEqual({})
  })

  it('keeps the first occurrence of a repeated key', () => {
    expect(parseStringSearch('?a=1&a=2')).toEqual({ a: '1' })
  })

  it('decodes percent escapes and plus signs', () => {
    expect(parseStringSearch('?q=a%20b%2Bc')).toEqual({ q: 'a b+c' })
    expect(parseStringSearch('?q=a+b')).toEqual({ q: 'a b' })
  })

  it('keeps quoted values literally (legacy URLs written by the default serializer)', () => {
    expect(parseStringSearch('?q=%22123%22')).toEqual({ q: '"123"' })
  })
})

describe('stringifyStringSearch', () => {
  it('writes numbers and booleans with String()', () => {
    expect(stringifyStringSearch({ page: 2, only: true })).toBe('?page=2&only=true')
  })

  it('does not quote numeric-looking strings', () => {
    expect(stringifyStringSearch({ q: '123' })).toBe('?q=123')
  })

  it('skips undefined and null', () => {
    expect(stringifyStringSearch({ a: undefined, b: null })).toBe('')
    expect(stringifyStringSearch({ a: undefined, b: 'x' })).toBe('?b=x')
  })

  it('throws for objects and arrays', () => {
    expect(() => stringifyStringSearch({ a: { b: 1 } })).toThrow(TypeError)
    expect(() => stringifyStringSearch({ a: [1, 2] })).toThrow(TypeError)
  })

  it('round-trips a path with its own query string', () => {
    const back = '/acme/admin/catalog?page=2&q=x y'
    const text = stringifyStringSearch({ back })
    expect(parseStringSearch(text)).toEqual({ back })
  })

  it('round-trips values that look like numbers or booleans', () => {
    const text = stringifyStringSearch({ q: '8991234567890', flag: 'true' })
    expect(parseStringSearch(text)).toEqual({ q: '8991234567890', flag: 'true' })
  })
})
