import type { AuditVerb } from '../domain/actions'
import type { AuditChannel } from '../domain/channel'
import { computeAuditDiff, type AuditSnapshot } from '../domain/diff'
import type { AuditEntityType } from '../domain/entity-catalog'
import type { AuditEntryInput } from './audit.service'

/** Per-entity description of what is tracked. Lives next to each module's repo (`server/audit-specs.ts`). */
export interface AuditEntitySpec<TRow> {
  readonly entityType: AuditEntityType
  /** Whitelist of snapshot keys. `snapshot()` must not return any other key. */
  readonly fields: readonly string[]
  /** Snapshot keys that hold arrays of `{id, label, ...}` members (diffed per member). */
  readonly listKeys?: readonly string[]
  readonly id: (row: TRow) => string
  /** Human name at the time of the change (stored in `entity_label`). */
  readonly label: (row: TRow) => string
  /** Tracked fields only; references already resolved to names. Arrays must be sorted deterministically. */
  readonly snapshot: (row: TRow) => AuditSnapshot
  /** Parent entity for the History tab (e.g. a SKU's product). */
  readonly root?: (row: TRow) => { readonly type: AuditEntityType; readonly id: string } | null
}

export interface BuildEntityChangeParams<TRow> {
  readonly verb: AuditVerb
  readonly before: TRow | null
  readonly after: TRow | null
  readonly actorUserId: string | null
  readonly occurredAt: string
  readonly outletId?: string | null
  readonly channel?: AuditChannel
  readonly batchId?: string | null
  readonly reasonCode?: string | null
  readonly reasonText?: string | null
}

function assertWhitelisted(
  entityType: string,
  fields: readonly string[],
  snapshot: AuditSnapshot,
): void {
  const allowed = new Set(fields)
  for (const key of Object.keys(snapshot)) {
    if (!allowed.has(key)) {
      throw new RangeError(`Audit snapshot key "${key}" is not whitelisted for ${entityType}`)
    }
  }
}

/**
 * Builds the audit entry for one entity change, or `null` when an update changed nothing.
 * Pass the result to `appendAudit` / `appendAuditBatch`.
 */
export function buildEntityChangeEntry<TRow>(
  spec: AuditEntitySpec<TRow>,
  params: BuildEntityChangeParams<TRow>,
): AuditEntryInput | null {
  const reference = params.after ?? params.before
  if (reference === null) throw new RangeError('before or after is required')

  const beforeSnapshot = params.before === null ? null : spec.snapshot(params.before)
  const afterSnapshot = params.after === null ? null : spec.snapshot(params.after)
  if (beforeSnapshot) assertWhitelisted(spec.entityType, spec.fields, beforeSnapshot)
  if (afterSnapshot) assertWhitelisted(spec.entityType, spec.fields, afterSnapshot)

  const diff = computeAuditDiff({
    verb: params.verb,
    listKeys: spec.listKeys,
    before: beforeSnapshot,
    after: afterSnapshot,
  })
  if (diff === null) return null

  const root = spec.root?.(reference) ?? null
  return {
    action: `${spec.entityType}.${params.verb}`,
    entityType: spec.entityType,
    entityId: spec.id(reference),
    entityLabel: spec.label(reference),
    rootEntityType: root?.type ?? null,
    rootEntityId: root?.id ?? null,
    beforeData: diff.before,
    afterData: diff.after,
    actorUserId: params.actorUserId,
    outletId: params.outletId ?? null,
    occurredAt: params.occurredAt,
    channel: params.channel,
    batchId: params.batchId ?? null,
    reasonCode: params.reasonCode ?? null,
    reasonText: params.reasonText ?? null,
  }
}
