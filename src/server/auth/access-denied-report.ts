import type { AdminAccessId } from '~/lib/admin-nav/access'
import { ADMIN_ACCESS } from '~/lib/admin-nav/access'
import { createDenialThrottle } from '~/lib/admin-nav/denial-throttle'
import { createLogger } from '~/server/log'
import { getContext } from '~/server/logging/log-context'
import { newRefId } from '~/server/logging/log-time'

// This lives outside the `.fn.ts` file on purpose: a server function file must not import
// server-only modules directly, or dev import protection rejects it once those modules are loaded.
const log = createLogger('admin-access')
// One warn line per member and page per minute; reloading the denied page must not flood the log.
const shouldWarn = createDenialThrottle(60_000)

export interface AccessDeniedInput {
  tenantId: string
  userId: string
  accessId?: AdminAccessId
}

/**
 * Logs that a member was shown the "access denied" page and returns the public reference for
 * `ADMIN_ACCESS_DENIED#<ref>`. The missing permission names stay in the log. A repeat inside the
 * throttle window drops to debug, so the ref shown to the member still has a line.
 */
export function reportAccessDenied(input: AccessDeniedInput, nowMs = Date.now()): { ref: string } {
  const ref = getContext()?.reqId ?? newRefId()
  const fields = {
    ...(input.accessId
      ? { route: input.accessId, reason: ADMIN_ACCESS[input.accessId].join(',') }
      : {}),
    tenantId: input.tenantId,
    userId: input.userId,
    publicCode: 'ADMIN_ACCESS_DENIED',
  }
  const key = `${input.tenantId}:${input.userId}:${input.accessId ?? '-'}`
  if (shouldWarn(key, nowMs)) {
    log.warn(fields, 'admin access denied')
  } else {
    log.debug(fields, 'admin access denied (repeat)')
  }
  return { ref }
}
