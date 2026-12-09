import '@tanstack/react-start/server-only'
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  ilike,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm'
import type { TenantTx } from '~/server/db'
import { AUDIT_ACTIONS } from '../domain/actions'
import { actorKindOf } from '../domain/actor-kind'
import { actionGroup } from '../domain/groups'
import { HIGH_RISK_ACTIONS, auditRisk } from '../domain/risk'
import type { AuditJsonValue, AuditLogView, AuditQueryFilter } from '../shared'
import { auditLog } from './schema'

function normalizeStartBound(raw: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00.000Z` : raw
}

function normalizeEndBound(raw: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T23:59:59.999Z` : raw
}

function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, (c) => `\\${c}`)
}

export type AuditRowFilter = AuditQueryFilter & {
  allowedOutletIds: readonly string[] | null
  afterSeq?: number | null
}

/** Returns `null` when the filter can match nothing (so callers can skip the query). */
function buildConditions(tenantId: string, filter: AuditRowFilter): SQL[] | null {
  const conditions: SQL[] = [eq(auditLog.tenantId, tenantId)]

  if (filter.outletId) {
    conditions.push(eq(auditLog.outletId, filter.outletId))
  } else if (filter.allowedOutletIds !== null) {
    if (filter.allowedOutletIds.length === 0) return null
    conditions.push(
      or(isNull(auditLog.outletId), inArray(auditLog.outletId, [...filter.allowedOutletIds]))!,
    )
  }

  if (filter.actorUserId) conditions.push(eq(auditLog.actorUserId, filter.actorUserId))
  if (filter.action) conditions.push(eq(auditLog.action, filter.action))

  if (filter.entityGroup) {
    const actions = AUDIT_ACTIONS.filter((a) => actionGroup(a) === filter.entityGroup)
    if (actions.length === 0) return null
    conditions.push(inArray(auditLog.action, [...actions]))
  }
  if (filter.riskOnly) conditions.push(inArray(auditLog.action, [...HIGH_RISK_ACTIONS]))

  if (filter.search && filter.search.trim().length > 0) {
    conditions.push(ilike(auditLog.entityLabel, `%${escapeLike(filter.search.trim())}%`))
  }

  if (filter.historyEntityType && filter.historyEntityId) {
    conditions.push(
      or(
        and(
          eq(auditLog.rootEntityType, filter.historyEntityType),
          eq(auditLog.rootEntityId, filter.historyEntityId),
        ),
        and(
          eq(auditLog.entityType, filter.historyEntityType),
          eq(auditLog.entityId, filter.historyEntityId),
        ),
      )!,
    )
  }

  if (filter.fromDate) conditions.push(gte(auditLog.occurredAt, normalizeStartBound(filter.fromDate)))
  if (filter.toDate) conditions.push(lte(auditLog.occurredAt, normalizeEndBound(filter.toDate)))
  if (filter.cursor) conditions.push(lt(auditLog.chainSeq, filter.cursor))
  if (filter.afterSeq) conditions.push(gt(auditLog.chainSeq, filter.afterSeq))

  return conditions
}

export async function countAuditRows(
  tx: TenantTx,
  tenantId: string,
  filter: AuditRowFilter,
): Promise<{ total: number; ahead: number }> {
  const conditions = buildConditions(tenantId, { ...filter, cursor: null, afterSeq: null })
  if (conditions === null) return { total: 0, ahead: 0 }
  const cursor = filter.cursor
  const res = await tx
    .select({
      total: sql<string>`count(*)`,
      ahead: cursor
        ? sql<string>`count(*) filter (where ${auditLog.chainSeq} >= ${cursor})`
        : sql<string>`0`,
    })
    .from(auditLog)
    .where(and(...conditions))
  return { total: Number(res[0]?.total ?? 0), ahead: Number(res[0]?.ahead ?? 0) }
}

export async function queryAuditRows(
  tx: TenantTx,
  tenantId: string,
  filter: AuditRowFilter,
): Promise<AuditLogView[]> {
  const conditions = buildConditions(tenantId, filter)
  if (conditions === null) return []

  const limit = Math.max(1, Math.min(500, filter.limit ?? 100))
  const orderClause = filter.sort === 'asc' ? asc(auditLog.chainSeq) : desc(auditLog.chainSeq)

  const rows = await tx
    .select({
      id: auditLog.id,
      chainSeq: auditLog.chainSeq,
      outletId: auditLog.outletId,
      registerId: auditLog.registerId,
      deviceId: auditLog.deviceId,
      actorUserId: auditLog.actorUserId,
      approverUserId: auditLog.approverUserId,
      action: auditLog.action,
      entityType: auditLog.entityType,
      entityId: auditLog.entityId,
      beforeData: auditLog.beforeData,
      afterData: auditLog.afterData,
      reasonCode: auditLog.reasonCode,
      reasonText: auditLog.reasonText,
      occurredAt: auditLog.occurredAt,
      recordedAt: auditLog.recordedAt,
      businessDate: auditLog.businessDate,
      channel: auditLog.channel,
      batchId: auditLog.batchId,
      ipTrunc: auditLog.ipTrunc,
      uaFamily: auditLog.uaFamily,
      entityLabel: auditLog.entityLabel,
      rootEntityType: auditLog.rootEntityType,
      rootEntityId: auditLog.rootEntityId,
    })
    .from(auditLog)
    .where(and(...conditions))
    .orderBy(orderClause)
    .limit(limit)

  if (rows.length === 0) return []

  const userIds = [
    ...new Set(
      rows
        .flatMap((r) => [r.actorUserId, r.approverUserId])
        .filter((id): id is string => Boolean(id)),
    ),
  ]
  const outletIds = [
    ...new Set(rows.map((r) => r.outletId).filter((id): id is string => Boolean(id))),
  ]

  const userNameMap = new Map<string, string>()
  if (userIds.length > 0) {
    const userIdList = sql.join(
      userIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )
    const userRes = await tx.execute(
      sql`SELECT id, display_name FROM app_user WHERE tenant_id = ${tenantId}::uuid AND id IN (${userIdList})`,
    )
    for (const u of userRes.rows as Array<{ id: string; display_name: string }>) {
      userNameMap.set(u.id.toLowerCase(), u.display_name)
    }
  }

  const outletMap = new Map<string, { name: string; timezone: string }>()
  if (outletIds.length > 0) {
    const outletIdList = sql.join(
      outletIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )
    const outletRes = await tx.execute(
      sql`SELECT id, name, timezone FROM outlet WHERE tenant_id = ${tenantId}::uuid AND id IN (${outletIdList})`,
    )
    for (const o of outletRes.rows as Array<{ id: string; name: string; timezone: string }>) {
      outletMap.set(o.id.toLowerCase(), { name: o.name, timezone: o.timezone })
    }
  }

  return rows.map((r) => {
    const outInfo = r.outletId ? outletMap.get(r.outletId.toLowerCase()) : undefined
    const beforeData = (r.beforeData ?? null) as AuditJsonValue
    const afterData = (r.afterData ?? null) as AuditJsonValue
    return {
      ...r,
      beforeData,
      afterData,
      actorName: r.actorUserId ? (userNameMap.get(r.actorUserId.toLowerCase()) ?? null) : null,
      approverName: r.approverUserId
        ? (userNameMap.get(r.approverUserId.toLowerCase()) ?? null)
        : null,
      outletName: outInfo?.name ?? null,
      outletTimezone: outInfo?.timezone ?? null,
      actorKind: actorKindOf({
        actorUserId: r.actorUserId,
        channel: r.channel,
        beforeData,
        afterData,
      }),
      group: actionGroup(r.action),
      risk: auditRisk(r.action),
    }
  })
}
