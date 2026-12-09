import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import { withTenantReadOnly } from '~/server/db'
import { AppError } from '~/server/error-classify'
import { maskOperatorId } from '../domain/actor-kind'
import {
  AUDIT_CSV_BASE_COLUMNS,
  AUDIT_CSV_SENSITIVE_COLUMNS,
  auditCsvFieldRecords,
} from '../domain/csv'
import type {
  AuditFilterOptions,
  AuditLogView,
  AuditPage,
  AuditQueryFilter,
  VerifyChainStatus,
} from '../shared'
import { countAuditRows, queryAuditRows } from './audit-query.repo'
import { verifyAuditChain } from './audit.service'

export interface AuditActorContext {
  readonly tenantId: string
  readonly appUserId: string
  readonly outletIds?: readonly string[] | null
  readonly permissions: ReadonlySet<string> | readonly string[]
}

function hasAuditPermission(actor: AuditActorContext, code: string): boolean {
  return actor.permissions instanceof Set
    ? actor.permissions.has(code)
    : (actor.permissions as readonly string[]).includes(code)
}

function assertAuditViewAccess(actor: AuditActorContext, outletId?: string | null): void {
  if (!hasAuditPermission(actor, 'audit.view')) {
    throw new AppError('FORBIDDEN', 'Missing permission audit.view')
  }
  // Only `null` grants every outlet; a missing scope (undefined) fails closed to no outlets.
  const outletIds = actor.outletIds === undefined ? [] : actor.outletIds
  if (outletId && outletIds !== null && !outletIds.includes(outletId)) {
    throw new AppError('FORBIDDEN', 'Outlet outside actor scope')
  }
}

const DEFAULT_PAGE_SIZE = 50
const MAX_PAGE_SIZE = 200

/** Hides IP, browser family, and operator identity from viewers without `audit.view_sensitive`. */
function maskForViewer(row: AuditLogView, sensitive: boolean): AuditLogView {
  if (sensitive) return row
  return {
    ...row,
    ipTrunc: null,
    uaFamily: null,
    beforeData: maskOperatorId(row.beforeData),
    afterData: maskOperatorId(row.afterData),
  }
}

export async function listAudit(
  actor: AuditActorContext,
  filter?: AuditQueryFilter,
): Promise<AuditPage> {
  assertAuditViewAccess(actor, filter?.outletId)
  const sensitive = hasAuditPermission(actor, 'audit.view_sensitive')
  const pageSize = Math.max(1, Math.min(MAX_PAGE_SIZE, filter?.limit ?? DEFAULT_PAGE_SIZE))
  const rowFilter = {
    ...filter,
    sort: 'desc' as const,
    limit: pageSize + 1,
    allowedOutletIds: actor.outletIds === undefined ? [] : actor.outletIds,
  }

  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const rows = await queryAuditRows(tx, actor.tenantId, rowFilter)
    const { total, ahead } = await countAuditRows(tx, actor.tenantId, rowFilter)
    const hasMore = rows.length > pageSize
    const page = hasMore ? rows.slice(0, pageSize) : rows
    return {
      rows: page.map((r) => maskForViewer(r, sensitive)),
      nextCursor: hasMore ? page[page.length - 1]!.chainSeq : null,
      total,
      offset: ahead,
    }
  })
}

const FORMULA_TRIGGER_RE = /^[=+\-@\t\r]/
/** A cell that is only a plain (possibly negative) number cannot be a formula, so it stays numeric. */
const PLAIN_NUMBER_RE = /^-?\d+(\.\d+)?$/

/**
 * Escapes any string cell against CSV formula injection (OWASP CSV injection protection)
 * and standard RFC 4180 double-quote escaping. Plain numbers such as "-95000" are left as they are so spreadsheets keep them numeric.
 */
export function escapeCsvCell(raw: unknown): string {
  if (raw === null || raw === undefined) return ''
  let text = typeof raw === 'string' ? raw : JSON.stringify(raw)
  if (FORMULA_TRIGGER_RE.test(text) && !PLAIN_NUMBER_RE.test(text)) {
    text = `'${text}`
  }
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`
  }
  return text
}

const CSV_PAGE = 500

function outletLocalTime(iso: string, timeZone: string | null): string {
  if (!timeZone) return ''
  try {
    return new Intl.DateTimeFormat('sv-SE', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(iso))
  } catch {
    return ''
  }
}

function csvActor(row: AuditLogView): string {
  if (row.actorName) return row.actorName
  if (row.actorUserId) return row.actorUserId
  return row.actorKind === 'PLATFORM' ? 'PLATFORM' : 'SYSTEM'
}

/** CSV lines (without trailing newline) for one audit row: one line per changed field. */
export function auditRowToCsvLines(row: AuditLogView, sensitive: boolean): string[] {
  return auditCsvFieldRecords(row.beforeData, row.afterData).map((rec) =>
    [
      String(row.chainSeq),
      row.occurredAt,
      outletLocalTime(row.occurredAt, row.outletTimezone),
      row.businessDate ?? '',
      row.outletName ?? '',
      csvActor(row),
      row.approverName ?? row.approverUserId ?? '',
      row.group ?? '',
      row.risk,
      row.action,
      row.entityType,
      row.entityLabel ?? '',
      row.entityId ?? '',
      rec.field,
      rec.before,
      rec.after,
      row.reasonCode ?? '',
      row.reasonText ?? '',
      row.channel ?? '',
      row.batchId ?? '',
      ...(sensitive ? [row.ipTrunc ?? '', row.uaFamily ?? ''] : []),
    ]
      .map(escapeCsvCell)
      .join(','),
  )
}

/** Streams the audit CSV (oldest first), one read transaction per page of 500 rows. */
export async function* streamAuditCsv(
  actor: AuditActorContext,
  filter: AuditQueryFilter,
): AsyncGenerator<string> {
  assertAuditViewAccess(actor, filter.outletId)
  const sensitive = hasAuditPermission(actor, 'audit.view_sensitive')
  const columns = [...AUDIT_CSV_BASE_COLUMNS, ...(sensitive ? AUDIT_CSV_SENSITIVE_COLUMNS : [])]
  yield `${columns.join(',')}\n`

  let afterSeq = 0
  for (;;) {
    const rows = await withTenantReadOnly(actor.tenantId, (tx) =>
      queryAuditRows(tx, actor.tenantId, {
        ...filter,
        cursor: null,
        sort: 'asc',
        limit: CSV_PAGE,
        afterSeq,
        allowedOutletIds: actor.outletIds === undefined ? [] : actor.outletIds,
      }),
    )
    if (rows.length === 0) return
    for (const row of rows) {
      for (const line of auditRowToCsvLines(maskForViewer(row, sensitive), sensitive)) {
        yield `${line}\n`
      }
    }
    afterSeq = rows[rows.length - 1]!.chainSeq
    if (rows.length < CSV_PAGE) return
  }
}

export async function verifyTenantAuditChain(
  actor: AuditActorContext,
): Promise<VerifyChainStatus> {
  assertAuditViewAccess(actor)
  return withTenantReadOnly(actor.tenantId, (tx) => verifyAuditChain(tx))
}

export async function listAuditFilterOptions(
  actor: AuditActorContext,
): Promise<AuditFilterOptions> {
  assertAuditViewAccess(actor)
  const scope = actor.outletIds === undefined ? [] : actor.outletIds
  if (scope !== null && scope.length === 0) return { actors: [], outlets: [] }

  return withTenantReadOnly(actor.tenantId, async (tx) => {
    // Outlet-limited viewers only see actors of their own outlets and of tenant-level rows.
    const scopeClause =
      scope === null
        ? sql``
        : sql`AND (a.outlet_id IS NULL OR a.outlet_id IN (${sql.join(
            scope.map((id) => sql`${id}::uuid`),
            sql`, `,
          )}))`
    const actorsRes = await tx.execute(
      sql`SELECT u.id, u.display_name
          FROM app_user u
          WHERE u.tenant_id = ${actor.tenantId}::uuid
            AND u.deleted_at IS NULL
            AND EXISTS (
              SELECT 1 FROM audit_log a
              WHERE a.tenant_id = u.tenant_id AND a.actor_user_id = u.id
              ${scopeClause}
            )
          ORDER BY u.display_name`,
    )
    const outletsRes = await tx.execute(
      sql`SELECT id, name FROM outlet
          WHERE tenant_id = ${actor.tenantId}::uuid AND deleted_at IS NULL
          ORDER BY name`,
    )
    const outlets = (outletsRes.rows as Array<{ id: string; name: string }>)
      .filter((o) => scope === null || scope.includes(o.id.toLowerCase()))
      .map((o) => ({ id: o.id.toLowerCase(), name: o.name }))
    return {
      actors: (actorsRes.rows as Array<{ id: string; display_name: string }>).map((u) => ({
        id: u.id.toLowerCase(),
        name: u.display_name,
      })),
      outlets,
    }
  })
}
