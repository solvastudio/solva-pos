import { describe, expect, it } from 'vitest'
import { computeEffectiveClock, evaluateStaffLock, pinFailureMessage } from './login-view'

describe('login view rules', () => {
  it('corrects the clock and never goes back past the newest seen time', () => {
    const seen = '2026-01-01T00:00:10.000Z'
    expect(computeEffectiveClock(null, 1000)).toEqual({ trustedNowMs: 1000, maxSeenMs: 1000 })
    expect(computeEffectiveClock({ offset_ms: 500, max_seen_time: seen }, 1000)).toEqual({
      trustedNowMs: 1500,
      maxSeenMs: Date.parse(seen),
    })
  })

  it('treats a staff member without a stored state as unlocked', () => {
    const res = evaluateStaffLock({
      userId: 'u1',
      deviceId: 'd1',
      lockStates: new Map(),
      epochByUser: new Map(),
      trustedNowMs: 0,
      maxSeenMs: 0,
    })
    expect(res.locked).toBe(false)
  })

  it('picks the message for each rejection', () => {
    expect(pinFailureMessage({ ok: false, reason: 'WRONG_PIN', remaining: 3 })).toEqual({
      key: 'pos.login.pinWrong',
      params: { n: 3 },
    })
    expect(pinFailureMessage({ ok: false, reason: 'LOCKED', remaining: 0, locked: { minutes: 5 } })).toEqual({
      key: 'pos.login.pinLocked',
      params: { menit: 5 },
    })
    expect(
      pinFailureMessage({ ok: false, reason: 'LOCKED', remaining: 0, locked: { needsReset: true } }),
    ).toEqual({ key: 'pos.login.needsReset' })
    expect(pinFailureMessage({ ok: false, reason: 'CRYPTO_FAILED', remaining: 4 }).key).toBe(
      'pos.login.cryptoFailed',
    )
  })
})
