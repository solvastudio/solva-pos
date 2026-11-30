import { describe, expect, it, vi } from 'vitest'
import { getContext, runWithContext } from '~/server/logging/log-context'

vi.mock('./rate-limit/client-ip', () => ({
  getClientIp: () => undefined,
}))

import { captureAuditRequestContext } from './audit-request-context'

describe('auth/audit-request-context', () => {
  it('captures ADMIN channel and User-Agent into LogContext', () => {
    runWithContext({ reqId: 't', env: 'test' }, () => {
      captureAuditRequestContext(
        new Request('http://x', { headers: { 'user-agent': 'curl/8' } }),
      )
      expect(getContext()?.auditChannel).toBe('ADMIN')
      expect(getContext()?.userAgent).toBe('curl/8')
    })
  })
})
