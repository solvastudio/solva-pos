import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { ADMIN_ACCESS_IDS } from '~/lib/admin-nav/access'
import { reportAccessDenied } from '~/server/auth/access-denied-report'
import { authMiddleware } from '~/server/auth/auth-middleware'
import { publicErrorMiddleware } from '../middleware'

const inputSchema = z.object({
  accessId: z.enum(ADMIN_ACCESS_IDS).optional(),
})

/**
 * Records that the signed-in member was shown the "access denied" page and returns the public
 * reference for `ADMIN_ACCESS_DENIED#<ref>`. Operational log only; this is not an audit event.
 * The missing permission names stay in the log and are never sent to the browser.
 */
export const reportAdminAccessDeniedFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => inputSchema.parse(raw))
  .middleware([publicErrorMiddleware, authMiddleware])
  .handler(async ({ data, context }): Promise<{ ref: string }> =>
    reportAccessDenied({
      tenantId: context.auth.tenantId,
      userId: context.auth.appUserId,
      accessId: data.accessId,
    }),
  )
