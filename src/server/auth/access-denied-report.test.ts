import { afterEach, describe, expect, it } from 'vitest'
import { captureLogs } from '../logging/logger-core'
import { reportAccessDenied } from './access-denied-report'

describe('reportAccessDenied', () => {
  let cap: ReturnType<typeof captureLogs> | null = null
  afterEach(() => cap?.stop())

  it('warns once, then drops repeats of the same member and page to debug', () => {
    cap = captureLogs('debug')
    const input = { tenantId: 't-1', userId: 'u-repeat', accessId: 'audit' as const }

    const first = reportAccessDenied(input, 0)
    const second = reportAccessDenied(input, 1_000)

    const entries = cap.entries()
    expect(entries.map((e) => e.msg)).toEqual([
      'admin access denied',
      'admin access denied (repeat)',
    ])
    expect(entries[0]).toMatchObject({ level: 'warn', route: 'audit', reason: 'audit.view' })
    expect(entries[1]).toMatchObject({ level: 'debug', route: 'audit' })
    expect(first.ref).toEqual(expect.any(String))
    expect(second.ref).toEqual(expect.any(String))
  })

  it('warns again after the window and for another page', () => {
    cap = captureLogs('debug')
    reportAccessDenied({ tenantId: 't-1', userId: 'u-window', accessId: 'audit' }, 0)
    reportAccessDenied({ tenantId: 't-1', userId: 'u-window', accessId: 'audit' }, 60_000)
    reportAccessDenied({ tenantId: 't-1', userId: 'u-window', accessId: 'users' }, 60_001)

    expect(cap.entries().map((e) => e.level)).toEqual(['warn', 'warn', 'warn'])
  })

  it('logs without route fields when no access id is given', () => {
    cap = captureLogs('debug')
    reportAccessDenied({ tenantId: 't-1', userId: 'u-none' }, 0)

    const [entry] = cap.entries()
    expect(entry).toMatchObject({ level: 'warn', publicCode: 'ADMIN_ACCESS_DENIED' })
    expect(entry).not.toHaveProperty('route')
  })
})
