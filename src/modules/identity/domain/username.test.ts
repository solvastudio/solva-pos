import { describe, expect, it } from 'vitest'
import { isValidUsername, normalizeUsername, usernameStem } from './username'

describe('identity/domain/username (BR-AUT-003)', () => {
  it('derives a valid base username stem from a display name', () => {
    expect(usernameStem('Juliya S.')).toBe('juliyas')
    expect(usernameStem('Al')).toBe('user')
    expect(usernameStem('ab cd')).toBe('abcd')
  })

  it('normalizes and validates POS usernames', () => {
    expect(normalizeUsername('  Juan1 ')).toBe('juan1')
    expect(isValidUsername('Juan')).toBe(false)
    expect(isValidUsername('juan1')).toBe(true)
    expect(isValidUsername('ab')).toBe(false)
    expect(isValidUsername('a'.repeat(21))).toBe(false)
  })
})
