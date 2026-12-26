import { describe, expect, it } from 'vitest'
import { validatePin } from './pin-policy'

describe('identity/domain/pin-policy', () => {
  it.each([
    ['', 'LENGTH'],
    ['4827', 'LENGTH'],
    ['48271', 'LENGTH'],
    ['1234567', 'LENGTH'],
    ['12a456', 'NOT_DIGITS'],
    ['12 456', 'NOT_DIGITS'],
    ['000000', 'WEAK'],
    ['999999', 'WEAK'],
    ['012345', 'WEAK'],
    ['123456', 'WEAK'],
    ['987654', 'WEAK'],
  ] as const)('rejects %j with %s', (pin, reason) => {
    expect(validatePin(pin)).toEqual({ ok: false, reason })
  })

  it.each(['482719', '135790', '112233', '121212'])('accepts %s', (pin) => {
    expect(validatePin(pin)).toEqual({ ok: true })
  })
})
