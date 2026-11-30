import { canonicalJson } from '~/lib/kernel'

export interface CanonicalAuditFields {
  id: string
  tenantId: string
  chainSeq: number
  outletId: string | null
  registerId: string | null
  deviceId: string | null
  actorUserId: string | null
  approverUserId: string | null
  action: string
  entityType: string
  entityId: string | null
  beforeData: unknown | null
  afterData: unknown | null
  reasonCode: string | null
  reasonText: string | null
  occurredAtDevice: string | null
  clockOffsetMs: number | null
  occurredAt: string
  recordedAt: string
  businessDate: string | null
  commandId: string | null
  requestRef: string | null
  schemaVersion: number | null
  appVersion: string | null
  /** Context columns added after the first release; see `canonicalizeAudit` for how they are hashed. */
  channel?: string | null
  batchId?: string | null
  ipTrunc?: string | null
  uaFamily?: string | null
  entityLabel?: string | null
  rootEntityType?: string | null
  rootEntityId?: string | null
}

export { canonicalJson }

/**
 * Serialize audit entry fields in a fixed column order for chained SHA-256 hashing.
 * The first 24 elements are frozen forever. The context columns form a 25th element that is only
 * appended when at least one of them is set, so hashes of rows written before those columns
 * existed (all null) stay byte-for-byte identical.
 */
export function canonicalizeAudit(f: CanonicalAuditFields): string {
  const ordered: unknown[] = [
    f.id,
    f.tenantId,
    f.chainSeq,
    f.outletId,
    f.registerId,
    f.deviceId,
    f.actorUserId,
    f.approverUserId,
    f.action,
    f.entityType,
    f.entityId,
    f.beforeData,
    f.afterData,
    f.reasonCode,
    f.reasonText,
    f.occurredAtDevice,
    f.clockOffsetMs,
    f.occurredAt,
    f.recordedAt,
    f.businessDate,
    f.commandId,
    f.requestRef,
    f.schemaVersion,
    f.appVersion,
  ]
  const extension = [
    f.channel ?? null,
    f.batchId ?? null,
    f.ipTrunc ?? null,
    f.uaFamily ?? null,
    f.entityLabel ?? null,
    f.rootEntityType ?? null,
    f.rootEntityId ?? null,
  ]
  if (extension.some((v) => v !== null)) {
    ordered.push(extension)
  }
  return canonicalJson(ordered)
}
