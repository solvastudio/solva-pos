import { describe, expect, it } from 'vitest'
import { FNB_ONLY_ROLE_CODES } from './business-type'
import { ROLE_DEFAULTS } from './default-roles'

describe('F&B-only default roles', () => {
  it('only names roles that really exist in the default role list', () => {
    const codes = new Set(ROLE_DEFAULTS.map((r) => r.code))
    for (const code of FNB_ONLY_ROLE_CODES) {
      expect(codes.has(code)).toBe(true)
    }
  })
})
