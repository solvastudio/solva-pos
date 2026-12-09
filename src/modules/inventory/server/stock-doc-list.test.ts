import { describe, expect, it } from 'vitest'
import { defaultDocWindow, escapeLike, searchPattern } from './stock-doc-list'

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

describe('defaultDocWindow', () => {
  it('ends on the latest outlet business date and spans 30 days', () => {
    expect(defaultDocWindow(['2026-12-08', '2026-12-09'], '2026-01-01')).toEqual({
      dateFrom: '2026-11-10',
      dateTo: '2026-12-09',
      defaulted: true,
    })
  })

  it('uses the fallback date when there is no outlet', () => {
    expect(defaultDocWindow([], '2026-12-09')).toEqual({
      dateFrom: '2026-11-10',
      dateTo: '2026-12-09',
      defaulted: true,
    })
  })
})
