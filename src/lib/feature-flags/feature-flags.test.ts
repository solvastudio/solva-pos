import { describe, expect, it } from 'vitest'
import { FEATURE_FLAGS, GR_PRICE_WARNING_FLAG, type FeatureFlagDefinition } from './registry'
import { resolveFlag, resolveFlagOnError, resolveIntParam } from './resolve'

describe('feature-flags resolution', () => {
  const closedFlag: FeatureFlagDefinition = {
    default: false,
    failMode: 'closed',
    description: 'Closed default flag',
  }
  const openFlag: FeatureFlagDefinition = {
    default: true,
    failMode: 'open',
    description: 'Open default flag',
  }

  it('registers the built-in inventory.gr_price_warning flag', () => {
    expect(Object.keys(FEATURE_FLAGS)).toEqual(['inventory.gr_price_warning'])
  })

  it('resolves active, deleted, missing, and error states per definition', () => {
    expect(resolveFlag(closedFlag, undefined)).toBe(false)
    expect(resolveFlag(openFlag, undefined)).toBe(true)

    expect(resolveFlag(closedFlag, { enabled: true, deleted: false })).toBe(true)
    expect(resolveFlag(closedFlag, { enabled: true, deleted: true })).toBe(false)
    expect(resolveFlag(openFlag, { enabled: false, deleted: false })).toBe(false)
    expect(resolveFlag(openFlag, { enabled: false, deleted: true })).toBe(true)

    expect(resolveFlagOnError(closedFlag)).toBe(false)
    expect(resolveFlagOnError(openFlag)).toBe(true)
  })

  it('resolves integer params with range guard and defaults', () => {
    expect(resolveIntParam(GR_PRICE_WARNING_FLAG, 'threshold_pct', null)).toBe(30)
    expect(resolveIntParam(GR_PRICE_WARNING_FLAG, 'threshold_pct', { threshold_pct: 50 })).toBe(50)
    expect(resolveIntParam(GR_PRICE_WARNING_FLAG, 'threshold_pct', { threshold_pct: 0 })).toBe(30)
    expect(resolveIntParam(GR_PRICE_WARNING_FLAG, 'threshold_pct', { threshold_pct: 101 })).toBe(30)
    expect(resolveIntParam(GR_PRICE_WARNING_FLAG, 'threshold_pct', { threshold_pct: 30.5 })).toBe(30)
    expect(resolveIntParam(GR_PRICE_WARNING_FLAG, 'threshold_pct', { threshold_pct: '40' })).toBe(30)
  })
})
