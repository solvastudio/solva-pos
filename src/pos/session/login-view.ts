import { normalizeUsername } from '~/modules/identity/shared'
import type { StaffPinStateRecord } from '../db/types'
import { applyEpoch, createInitialPinState, isLocked, type PinLockEvaluation } from './pin-state'
import type { VerifyPinResult } from './pin-verify'

export interface ClockMeta {
  readonly offset_ms: number
  readonly max_seen_time: string
}

/** Server-corrected "now", never earlier than the newest time this device has seen. */
export function computeEffectiveClock(
  clock: ClockMeta | null,
  nowMs: number,
): { trustedNowMs: number; maxSeenMs: number } {
  const trustedNowMs = nowMs + (clock?.offset_ms ?? 0)
  const parsedMax = clock?.max_seen_time ? Date.parse(clock.max_seen_time) : Number.NaN
  const maxSeenMs = Number.isFinite(parsedMax) ? Math.max(parsedMax, trustedNowMs) : trustedNowMs
  return { trustedNowMs, maxSeenMs }
}

/** Lock state of one staff member after applying the current PIN epoch. */
export function evaluateStaffLock(input: {
  userId: string
  deviceId: string
  lockStates: ReadonlyMap<string, StaffPinStateRecord>
  epochByUser: ReadonlyMap<string, number>
  trustedNowMs: number
  maxSeenMs: number
}): PinLockEvaluation {
  const epoch = input.epochByUser.get(input.userId) ?? 1
  const state =
    input.lockStates.get(input.userId) ?? createInitialPinState(input.userId, input.deviceId, epoch)
  return isLocked(applyEpoch(state, epoch).state, input.trustedNowMs, input.maxSeenMs)
}

/** The i18n message for a rejected PIN. */
export function pinFailureMessage(res: Extract<VerifyPinResult, { ok: false }>): {
  key: string
  params?: Record<string, string | number>
} {
  if (res.reason === 'LOCKED' && res.locked) {
    return 'needsReset' in res.locked
      ? { key: 'pos.login.needsReset' }
      : { key: 'pos.login.pinLocked', params: { menit: res.locked.minutes } }
  }
  if (res.reason === 'CRYPTO_FAILED') return { key: 'pos.login.cryptoFailed', params: { ref: 'APP_ERROR' } }
  return { key: 'pos.login.pinWrong', params: { n: res.remaining } }
}

/** Staff signing in with `raw` as username; null when nobody on this device uses it. */
export function findStaffByUsername<T extends { username: string | null }>(
  staff: readonly T[],
  raw: string,
): T | null {
  const username = normalizeUsername(raw)
  if (!username) return null
  return staff.find((s) => s.username === username) ?? null
}
