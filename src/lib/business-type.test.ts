import { describe, expect, it } from 'vitest'
import {
  BUSINESS_TYPES,
  businessTypeAllowsFnb,
  isBusinessType,
  parseBusinessType,
} from './business-type'

describe('business type', () => {
  it('knows exactly three types and rejects anything else', () => {
    expect([...BUSINESS_TYPES]).toEqual(['FNB', 'RETAIL', 'BOTH'])
    expect(isBusinessType('RETAIL')).toBe(true)
    expect(isBusinessType('retail')).toBe(false)
    expect(isBusinessType(null)).toBe(false)
  })

  it('falls back to BOTH for a missing or unknown value, and allows F&B everywhere except RETAIL', () => {
    expect(parseBusinessType(undefined)).toBe('BOTH')
    expect(parseBusinessType('X')).toBe('BOTH')
    expect(parseBusinessType('FNB')).toBe('FNB')
    expect(businessTypeAllowsFnb('FNB')).toBe(true)
    expect(businessTypeAllowsFnb('BOTH')).toBe(true)
    expect(businessTypeAllowsFnb('RETAIL')).toBe(false)
  })
})
