import { redirect } from '@tanstack/react-router'
import { describe, expect, it } from 'vitest'
import { createLastSessionCache, resolveAdminSession } from './session-fallback'

interface S {
  tenantSlug: string
  name: string
}

const acme: S = { tenantSlug: 'acme', name: 'owner' }

function setup(overrides: { isBrowser?: boolean; slug?: string } = {}) {
  const cache = createLastSessionCache<S>()
  const run = (fetchSession: () => Promise<S | null>) =>
    resolveAdminSession({
      slug: overrides.slug ?? 'acme',
      isBrowser: overrides.isBrowser ?? true,
      fetchSession,
      cache,
    })
  return { cache, run }
}

describe('resolveAdminSession', () => {
  it('returns a fresh session and remembers it in the browser', async () => {
    const { cache, run } = setup()
    await expect(run(async () => acme)).resolves.toEqual({ session: acme, stale: false })
    expect(cache.recall('acme')).toBe(acme)
  })

  it('clears the remembered session when the server reports no session', async () => {
    const { cache, run } = setup()
    await run(async () => acme)
    await expect(run(async () => null)).resolves.toEqual({ session: null, stale: false })
    expect(cache.recall('acme')).toBeNull()
  })

  it('falls back to the last session of the same tenant when the refresh fails', async () => {
    const { run } = setup()
    await run(async () => acme)
    const failing = () => Promise.reject(new Error('TIMEOUT#20261201-101500-ab12c'))
    await expect(run(failing)).resolves.toEqual({ session: acme, stale: true })
  })

  it('lets the caller refresh the remembered session before reusing it', async () => {
    const { cache } = setup()
    cache.remember(acme)
    const result = await resolveAdminSession({
      slug: 'acme',
      isBrowser: true,
      fetchSession: () => Promise.reject(new Error('boom')),
      cache,
      refreshStale: (s) => ({ ...s, name: 'refreshed' }),
    })
    expect(result).toEqual({ session: { ...acme, name: 'refreshed' }, stale: true })
  })

  it('does not call refreshStale for a fresh session', async () => {
    const { cache } = setup()
    let calls = 0
    await resolveAdminSession({
      slug: 'acme',
      isBrowser: true,
      fetchSession: async () => acme,
      cache,
      refreshStale: (s) => {
        calls += 1
        return s
      },
    })
    expect(calls).toBe(0)
  })

  it('rethrows when there is no remembered session', async () => {
    const { run } = setup()
    await expect(run(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom')
  })

  it('never reuses the session of another tenant', async () => {
    const { cache, run } = setup({ slug: 'beta' })
    cache.remember(acme)
    await expect(run(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom')
  })

  it('never remembers or reuses a session on the server', async () => {
    const { cache, run } = setup({ isBrowser: false })
    await run(async () => acme)
    expect(cache.recall('acme')).toBeNull()
    cache.remember(acme)
    await expect(run(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom')
  })

  it('does not swallow router redirects', async () => {
    const { cache, run } = setup()
    cache.remember(acme)
    const thrown = redirect({ href: '/acme/admin/login' })
    await expect(run(() => Promise.reject(thrown))).rejects.toBe(thrown)
  })
})
