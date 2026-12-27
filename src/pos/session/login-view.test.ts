import { describe, expect, it } from 'vitest'
import { findStaffByUsername } from './login-view'

describe('pos/session/login-view findStaffByUsername', () => {
  const staff = [
    { userId: '1', username: 'kasir1' },
    { userId: '2', username: 'sup1' },
  ]

  it('matches case-insensitively with whitespace trimmed', () => {
    expect(findStaffByUsername(staff, '  KASIR1 ')).toEqual(staff[0])
  })

  it('returns null for empty or unknown username', () => {
    expect(findStaffByUsername(staff, '   ')).toBeNull()
    expect(findStaffByUsername(staff, 'unknown')).toBeNull()
  })
})
