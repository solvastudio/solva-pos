import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import {
  listAudit,
  listAuditFilterOptions,
  verifyTenantAuditChain,
} from '~/modules/audit/public'
import {
  AUDIT_GROUPS,
  type AuditFilterOptions,
  type AuditPage,
  type VerifyChainStatus,
} from '~/modules/audit/shared'
import type { MutationActionResult } from '~/modules/identity/shared'
import { requirePermission } from '~/server/auth/auth-middleware'
import { publicErrorMiddleware, runValidatedAction } from '../middleware'

const auditFilterSchema = z
  .object({
    actorUserId: z.string().uuid().nullable().optional(),
    action: z.string().max(60).nullable().optional(),
    outletId: z.string().uuid().nullable().optional(),
    entityGroup: z.enum(AUDIT_GROUPS).nullable().optional(),
    riskOnly: z.boolean().optional(),
    search: z.string().trim().max(100).nullable().optional(),
    historyEntityType: z.string().max(60).nullable().optional(),
    historyEntityId: z.string().uuid().nullable().optional(),
    fromDate: z.string().max(32).nullable().optional(),
    toDate: z.string().max(32).nullable().optional(),
    sort: z.enum(['asc', 'desc']).optional(),
    limit: z.number().int().min(1).max(200).optional(),
    cursor: z.number().int().positive().nullable().optional(),
  })
  .optional()

export const listAuditFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => auditFilterSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('audit.view')])
  .handler(async ({ data, context }): Promise<AuditPage> => {
    return listAudit(context.auth, data ?? {})
  })

export const listAuditFilterOptionsFn = createServerFn({ method: 'GET' })
  .middleware([publicErrorMiddleware, requirePermission('audit.view')])
  .handler(async ({ context }): Promise<AuditFilterOptions> => {
    return listAuditFilterOptions(context.auth)
  })

export const verifyAuditChainFn = createServerFn({ method: 'POST' })
  .middleware([publicErrorMiddleware, requirePermission('audit.view')])
  .handler(async ({ context }): Promise<MutationActionResult<VerifyChainStatus>> => {
    return runValidatedAction(() => verifyTenantAuditChain(context.auth))
  })
