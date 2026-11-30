import '@tanstack/react-start/server-only'
import { z } from 'zod'
import { normalizeSlug } from '~/lib/kernel'
import { streamAuditCsv } from '~/modules/audit/public'
import { AUDIT_GROUPS, type AuditQueryFilter } from '~/modules/audit/shared'
import { getAuthContext } from '~/server/auth/auth-context'
import { createLogger } from '~/server/log'

const log = createLogger('audit.export')
const MAX_RANGE_MS = 90 * 86_400_000

const querySchema = z.object({
  from: z.iso.datetime(),
  to: z.iso.datetime(),
  actorUserId: z.string().uuid().optional(),
  outletId: z.string().uuid().optional(),
  group: z.enum(AUDIT_GROUPS).optional(),
  search: z.string().trim().max(100).optional(),
  riskOnly: z.literal('1').optional(),
})

function jsonError(status: number, code: string, messageKey?: string): Response {
  return Response.json({ error: { code, ...(messageKey ? { messageKey } : {}) } }, { status })
}

/** `GET /<slug>/admin/api/audit-export`: streams the audit CSV for a required range of at most 90 days. */
export async function handleAuditExport(request: Request, rawSlug: string): Promise<Response> {
  const slug = normalizeSlug(rawSlug)
  const ctx = await getAuthContext(request, slug)
  if (!ctx) return jsonError(401, 'UNAUTHORIZED')
  if (!ctx.permissions.has('audit.view')) return jsonError(403, 'FORBIDDEN')

  const url = new URL(request.url)
  const parsed = querySchema.safeParse(Object.fromEntries(url.searchParams))
  if (!parsed.success) return jsonError(400, 'VALIDATION_FAILED', 'admin.audit.exportRangeInvalid')
  const q = parsed.data

  const span = Date.parse(q.to) - Date.parse(q.from)
  if (!(span >= 0)) return jsonError(400, 'VALIDATION_FAILED', 'admin.audit.exportRangeInvalid')
  if (span > MAX_RANGE_MS) return jsonError(400, 'VALIDATION_FAILED', 'admin.audit.exportRangeTooLong')

  if (q.outletId && ctx.outletIds !== null && !ctx.outletIds.includes(q.outletId)) {
    return jsonError(403, 'FORBIDDEN')
  }

  const filter: AuditQueryFilter = {
    fromDate: q.from,
    toDate: q.to,
    actorUserId: q.actorUserId ?? null,
    outletId: q.outletId ?? null,
    entityGroup: q.group ?? null,
    search: q.search ?? null,
    riskOnly: q.riskOnly === '1',
  }

  const iterator = streamAuditCsv(ctx, filter)[Symbol.asyncIterator]()
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await iterator.next()
        if (done) controller.close()
        else controller.enqueue(encoder.encode(value))
      } catch (err: unknown) {
        log.error({ err }, 'audit export failed')
        controller.error(err)
      }
    },
    async cancel() {
      await iterator.return?.(undefined)
    },
  })

  const filename = `solva-audit-${q.from.slice(0, 10)}_${q.to.slice(0, 10)}.csv`
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  })
}
