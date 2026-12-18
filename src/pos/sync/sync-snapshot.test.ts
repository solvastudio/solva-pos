import { describe, expect, it } from 'vitest'
import { deriveSyncBanners } from './sync-snapshot'

const NOW = Date.parse('2026-12-18T00:00:00Z')

describe('deriveSyncBanners', () => {
  it('reports an unlocked device with nothing to update when no rules are stored', () => {
    expect(
      deriveSyncBanners({ devState: { kind: 'OK' } as never, syncFlags: null, minSupported: null, trustedNowMs: NOW }),
    ).toEqual({ device: 'OK', leaseHoursLeft: undefined, update: 'NONE', serverBehind: false })
  })

  it('shows the lease warning with the hours left, and locks on a revoked device', () => {
    const warn = deriveSyncBanners({
      devState: { kind: 'LEASE_WARNING', hoursLeft: 5 } as never,
      syncFlags: null,
      minSupported: null,
      trustedNowMs: NOW,
    })
    expect(warn.device).toBe('LEASE_WARNING')
    expect(warn.leaseHoursLeft).toBe(5)
    expect(
      deriveSyncBanners({ devState: { kind: 'REVOKED' } as never, syncFlags: null, minSupported: null, trustedNowMs: NOW })
        .device,
    ).toBe('LOCKED')
  })

  it('requires an update when the server says so, and flags a server that is behind', () => {
    const res = deriveSyncBanners({
      devState: { kind: 'OK' } as never,
      syncFlags: { update_required: true, server_behind: true } as never,
      minSupported: null,
      trustedNowMs: NOW,
    })
    expect(res.update).toBe('REQUIRED')
    expect(res.serverBehind).toBe(true)
  })
})
