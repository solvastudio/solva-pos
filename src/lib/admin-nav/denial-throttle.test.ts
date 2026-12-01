import { describe, expect, it } from 'vitest'
import { createDenialThrottle } from './denial-throttle'

describe('createDenialThrottle', () => {
  it('lets the first call through and swallows repeats inside the window', () => {
    const allow = createDenialThrottle(60_000)
    expect(allow('a', 0)).toBe(true)
    expect(allow('a', 59_999)).toBe(false)
  })

  it('lets the key through again once the window has passed', () => {
    const allow = createDenialThrottle(60_000)
    allow('a', 0)
    expect(allow('a', 60_000)).toBe(true)
  })

  it('keeps separate keys apart', () => {
    const allow = createDenialThrottle(60_000)
    expect(allow('a', 0)).toBe(true)
    expect(allow('b', 1)).toBe(true)
  })

  it('stays bounded: expired keys are dropped, then a full map is reset', () => {
    const allow = createDenialThrottle(1_000, 2)
    allow('a', 0)
    allow('b', 0)
    // Both entries expired, so they are dropped and room is made for 'c'.
    expect(allow('c', 2_000)).toBe(true)
    expect(allow('c', 2_001)).toBe(false)
    allow('d', 2_002)
    // Map is full of recent keys: it resets, so 'c' is forgotten and passes again.
    expect(allow('e', 2_003)).toBe(true)
    expect(allow('c', 2_004)).toBe(true)
  })
})
