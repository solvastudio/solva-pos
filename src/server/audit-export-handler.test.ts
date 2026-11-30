import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getAuthContextMock, streamAuditCsvMock } = vi.hoisted(() => ({
  getAuthContextMock: vi.fn(),
  streamAuditCsvMock: vi.fn(),
}))

vi.mock('~/server/auth/auth-context', () => ({
  getAuthContext: getAuthContextMock,
}))

vi.mock('~/modules/audit/public', () => ({
  streamAuditCsv: streamAuditCsvMock,
}))

import { handleAuditExport } from './audit-export-handler'

function authCtx(overrides: Partial<{ permissions: Set<string>; outletIds: string[] | null }> = {}) {
  return {
    tenantId: '11111111-1111-4111-8111-111111111111',
    appUserId: '22222222-2222-4222-8222-222222222222',
    outletIds: null,
    permissions: new Set(['audit.view']),
    ...overrides,
  }
}

describe('server/audit-export-handler', () => {
  beforeEach(() => {
    getAuthContextMock.mockReset()
    streamAuditCsvMock.mockReset()
    streamAuditCsvMock.mockImplementation(async function* () {
      yield 'h\n'
      yield '1\n'
    })
  })

  it('1. returns 401 when unauthenticated', async () => {
    getAuthContextMock.mockResolvedValue(null)
    const res = await handleAuditExport(
      new Request('https://x.test/acme/admin/api/audit-export?from=2026-11-01T00:00:00Z&to=2026-11-02T00:00:00Z'),
      'acme',
    )
    expect(res.status).toBe(401)
  })

  it('2. returns 403 when missing audit.view permission', async () => {
    getAuthContextMock.mockResolvedValue(authCtx({ permissions: new Set() }))
    const res = await handleAuditExport(
      new Request('https://x.test/acme/admin/api/audit-export?from=2026-11-01T00:00:00Z&to=2026-11-02T00:00:00Z'),
      'acme',
    )
    expect(res.status).toBe(403)
  })

  it('3. returns 400 when from/to missing', async () => {
    getAuthContextMock.mockResolvedValue(authCtx())
    const res = await handleAuditExport(
      new Request('https://x.test/acme/admin/api/audit-export'),
      'acme',
    )
    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({
      error: { code: 'VALIDATION_FAILED', messageKey: 'admin.audit.exportRangeInvalid' },
    })
  })

  it('4. returns 400 when to is before from', async () => {
    getAuthContextMock.mockResolvedValue(authCtx())
    const res = await handleAuditExport(
      new Request('https://x.test/acme/admin/api/audit-export?from=2026-11-05T00:00:00Z&to=2026-11-01T00:00:00Z'),
      'acme',
    )
    expect(res.status).toBe(400)
  })

  it('5. returns 400 when range exceeds 90 days', async () => {
    getAuthContextMock.mockResolvedValue(authCtx())
    const res = await handleAuditExport(
      new Request('https://x.test/acme/admin/api/audit-export?from=2026-01-01T00:00:00Z&to=2026-04-02T00:00:01Z'),
      'acme',
    )
    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({
      error: { code: 'VALIDATION_FAILED', messageKey: 'admin.audit.exportRangeTooLong' },
    })
  })

  it('6. streams CSV when range is 90 days', async () => {
    getAuthContextMock.mockResolvedValue(authCtx())
    const res = await handleAuditExport(
      new Request('https://x.test/acme/admin/api/audit-export?from=2026-01-01T00:00:00Z&to=2026-04-01T00:00:00Z'),
      'acme',
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/csv')
    expect(res.headers.get('content-disposition')).toContain('attachment')
    expect(res.headers.get('content-disposition')).toContain('solva-audit-')
    await expect(res.text()).resolves.toBe('h\n1\n')
  })

  it('7. returns 403 when requested outletId is outside actor scope', async () => {
    const allowed = '33333333-3333-4333-8333-333333333333'
    const foreign = '44444444-4444-4444-8444-444444444444'
    getAuthContextMock.mockResolvedValue(authCtx({ outletIds: [allowed] }))
    const res = await handleAuditExport(
      new Request(
        `https://x.test/acme/admin/api/audit-export?from=2026-11-01T00:00:00Z&to=2026-11-02T00:00:00Z&outletId=${foreign}`,
      ),
      'acme',
    )
    expect(res.status).toBe(403)
  })
})
