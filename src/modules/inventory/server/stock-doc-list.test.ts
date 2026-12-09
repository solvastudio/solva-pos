import { describe, expect, it } from 'vitest'
import { escapeLike, searchPattern } from './stock-doc-list'

describe('stock-doc-list helpers', () => {
  it('escapes backslash and LIKE wildcards % and _', () => {
    expect(escapeLike('50%_a\\b')).toBe('50\\%\\_a\\\\b')
  })

  it('trims search query or returns null when empty', () => {
    expect(searchPattern('  susu ')).toBe('%susu%')
    expect(searchPattern('   ')).toBeNull()
    expect(searchPattern(undefined)).toBeNull()
  })
})
