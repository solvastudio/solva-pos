import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import { authFormError } from './auth-form-error'

const t = ((key: string, opts?: { menit?: number }) =>
  opts?.menit === undefined ? key : `${key}:${opts.menit}`) as unknown as TFunction

describe('authFormError', () => {
  it('keeps the credential message only for a real rejection', () => {
    expect(authFormError(t, { status: 401 }, null, 'sys.code.invalid')).toBe('sys.code.invalid')
    expect(authFormError(t, null, null, 'sys.code.invalid')).toBe('error.TIMEOUT.action')
    expect(authFormError(t, { status: 502 }, null, 'sys.code.invalid')).toBe('error.DB_UNAVAILABLE.action')
  })

  it('shows the wait time when rate limited', () => {
    const body = { error: { code: 'RATE_LIMITED' }, retry_after_minutes: 7 }
    expect(authFormError(t, { status: 429 }, body, 'sys.code.invalid')).toBe('error.RATE_LIMITED.actionMinutes:7')
  })
})
