import { beforeEach, describe, expect, it } from 'vitest'
import {
  clearLoginFailures,
  LOGIN_FAIL_WINDOW_MS,
  loginAuditTrackedCount,
  noteLoginBlocked,
  noteLoginFailure,
  resetLoginAuditForTests,
} from './login-audit'

describe('auth/login-audit window tracking', () => {
  beforeEach(() => {
    resetLoginAuditForTests()
  })

  it('1-3. emits burst once on the 5th failure and ignores 6th and 7th', () => {
    const t0 = 1_760_000_000_000
    for (let i = 1; i <= 4; i += 1) {
      expect(noteLoginFailure('k', t0 + i)).toEqual({ count: i, emitBurst: false })
    }
    expect(noteLoginFailure('k', t0 + 5)).toEqual({ count: 5, emitBurst: true })
    expect(noteLoginFailure('k', t0 + 6)).toEqual({ count: 6, emitBurst: false })
    expect(noteLoginFailure('k', t0 + 7)).toEqual({ count: 7, emitBurst: false })
  })

  it('4 & 5. keeps same window at +15m inclusive and resets after +15m + 1ms', () => {
    const t0 = 1_760_000_000_000
    for (let i = 1; i <= 4; i += 1) noteLoginFailure('k', t0)
    expect(noteLoginFailure('k', t0 + LOGIN_FAIL_WINDOW_MS)).toEqual({ count: 5, emitBurst: true })
    expect(noteLoginFailure('k', t0 + LOGIN_FAIL_WINDOW_MS + 1)).toEqual({
      count: 1,
      emitBurst: false,
    })
  })

  it('6. emits blocked once per window', () => {
    const t0 = 1_760_000_000_000
    expect(noteLoginBlocked('k', t0)).toEqual({ count: 0, emitBlocked: true })
    expect(noteLoginBlocked('k', t0 + 10)).toEqual({ count: 0, emitBlocked: false })
  })

  it('7. tracks separate keys independently', () => {
    const t0 = 1_760_000_000_000
    for (let i = 0; i < 4; i += 1) noteLoginFailure('a', t0)
    expect(noteLoginFailure('b', t0)).toEqual({ count: 1, emitBurst: false })
  })

  it('8. resets counter on clearLoginFailures', () => {
    const t0 = 1_760_000_000_000
    for (let i = 0; i < 4; i += 1) noteLoginFailure('k', t0)
    clearLoginFailures('k')
    for (let i = 1; i <= 4; i += 1) {
      expect(noteLoginFailure('k', t0)).toEqual({ count: i, emitBurst: false })
    }
  })

  it('9. caps tracked window keys at 5,000 entries', () => {
    const t0 = 1_760_000_000_000
    for (let i = 0; i < 5_001; i += 1) {
      noteLoginFailure(`k-${i}`, t0)
    }
    expect(loginAuditTrackedCount()).toBeLessThanOrEqual(5_000)
  })
})
