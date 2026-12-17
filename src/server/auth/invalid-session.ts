import '@tanstack/react-start/server-only'
import { formatPublicCode } from '~/lib/contracts/error-codes'
import { getContext } from '~/server/logging/log-context'
import { createLogger } from '~/server/log'
import { newRefId } from '~/server/logging/log-time'
import { getTenantSessionCookieName } from './auth-factory'

const log = createLogger('admin-session')

/**
 * Reference code for the "session not valid here" screen (SCR-S03): the address still receives a
 * session cookie that no longer works. `null` means there is no session cookie, so just sign in.
 */
export function invalidSessionRef(request: Request, slug: string): string | null {
  const name = getTenantSessionCookieName(slug)
  const sent = (request.headers.get('cookie') ?? '').split(';').some((part) => {
    const key = part.split('=', 1)[0]!.trim()
    return key === name || key === `__Secure-${name}`
  })
  if (!sent) return null
  const publicCode = formatPublicCode('UNAUTHORIZED', getContext()?.reqId ?? newRefId())
  log.info({ publicCode }, 'admin session cookie is no longer valid')
  return publicCode
}
