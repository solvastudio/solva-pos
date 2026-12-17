import { describe, expect, it } from 'vitest'
import { invalidSessionRef } from './invalid-session'

const request = (cookie?: string) =>
  new Request('http://localhost/acme/admin', cookie ? { headers: { cookie } } : undefined)

describe('invalidSessionRef (SCR-S03)', () => {
  it('returns a reference only when this address sends its own session cookie', () => {
    expect(invalidSessionRef(request(), 'acme')).toBeNull()
    expect(invalidSessionRef(request('solva_s_beta.session_token=x; theme=dark'), 'acme')).toBeNull()
    expect(invalidSessionRef(request('theme=dark; solva_s_acme.session_token=x'), 'acme')).toMatch(
      /^UNAUTHORIZED#/,
    )
    expect(invalidSessionRef(request('__Secure-solva_s_acme.session_token=x'), 'acme')).toMatch(
      /^UNAUTHORIZED#/,
    )
  })
})
