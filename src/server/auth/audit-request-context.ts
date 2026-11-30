import '@tanstack/react-start/server-only'
import { setContextField } from '~/server/logging/log-context'
import { getClientIp } from './rate-limit/client-ip'

/**
 * Records the caller's IP and browser (User-Agent) in the per-request context so audit entries
 * written during this request can carry a truncated IP and the browser family. Never logged.
 */
export function captureAuditRequestContext(request: Request): void {
  setContextField('auditChannel', 'ADMIN')
  const ip = getClientIp(request)
  if (ip) setContextField('clientIp', ip)
  const ua = request.headers.get('user-agent')
  if (ua) setContextField('userAgent', ua.slice(0, 400))
}
