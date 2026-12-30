import type { AuditActorKind } from './domain/actor-kind'
import type { AuditGroup } from './domain/entity-catalog'
import type { AuditJsonValue } from './domain/json'
import type { AuditRisk } from './domain/risk'

export {
  AUDIT_ACTIONS,
  AUDIT_VERBS,
  AUTH_AUDIT_ACTIONS,
  GENERIC_AUDIT_ACTIONS,
  LEGACY_AUDIT_ACTIONS,
  isAuditAction,
  type AuditAction,
  type AuditVerb,
} from './domain/actions'
export { AUDIT_CHANNELS, isAuditChannel, type AuditChannel } from './domain/channel'
export {
  AUDIT_ENTITIES,
  AUDIT_GROUPS,
  entityGroup,
  isAuditEntityType,
  type AuditEntityType,
  type AuditGroup,
} from './domain/entity-catalog'
export { actionGroup } from './domain/groups'
export { HIGH_RISK_ACTIONS, auditRisk, type AuditRisk } from './domain/risk'
export { actorKindOf, maskOperatorId, type AuditActorKind } from './domain/actor-kind'
export { truncateIp, uaFamily } from './domain/request-context'
export {
  computeAuditDiff,
  type AuditListDiff,
  type AuditListMember,
  type AuditSnapshot,
  type ComputedDiff,
} from './domain/diff'
export type { CanonicalAuditFields } from './domain/canonical'
export {
  asJsonObject,
  isListDiffValue,
  type AuditJsonObject,
  type AuditJsonValue,
} from './domain/json'

export interface AuditLogView {
  readonly id: string
  readonly chainSeq: number
  readonly outletId: string | null
  readonly outletName: string | null
  readonly outletTimezone: string | null
  readonly registerId: string | null
  readonly deviceId: string | null
  readonly actorUserId: string | null
  readonly actorName: string | null
  readonly approverUserId: string | null
  readonly approverName: string | null
  readonly action: string
  readonly entityType: string
  readonly entityId: string | null
  readonly beforeData: AuditJsonValue
  readonly afterData: AuditJsonValue
  readonly reasonCode: string | null
  readonly reasonText: string | null
  readonly occurredAt: string
  readonly recordedAt: string
  readonly businessDate: string | null
  readonly channel: string | null
  readonly batchId: string | null
  readonly entityLabel: string | null
  readonly rootEntityType: string | null
  readonly rootEntityId: string | null
  /** Truncated IP and browser family. Null unless the viewer holds `audit.view_sensitive`. */
  readonly ipTrunc: string | null
  readonly uaFamily: string | null
  readonly actorKind: AuditActorKind
  readonly group: AuditGroup | null
  readonly risk: AuditRisk
}

export interface AuditQueryFilter {
  readonly actorUserId?: string | null
  readonly action?: string | null
  readonly outletId?: string | null
  readonly entityGroup?: AuditGroup | null
  readonly riskOnly?: boolean
  /** Case-insensitive substring of the entity label. */
  readonly search?: string | null
  /** History of one record: its own entries plus entries whose root is that record. */
  readonly historyEntityType?: string | null
  readonly historyEntityId?: string | null
  /** ISO instants (UTC) or `YYYY-MM-DD` (treated as a UTC day). */
  readonly fromDate?: string | null
  readonly toDate?: string | null
  readonly sort?: 'asc' | 'desc'
  readonly limit?: number
  /** Return rows with `chain_seq` strictly below this value (keyset pagination, newest first). */
  readonly cursor?: number | null
}

export interface AuditPage {
  readonly rows: readonly AuditLogView[]
  /** Pass as `cursor` to get the next page; null on the last page. */
  readonly nextCursor: number | null
  /** Number of entries matching the filter (ignores `cursor`). */
  readonly total: number
  /** Number of matching entries newer than this page (0 on the first page); `offset + 1` is the first row number. */
  readonly offset: number
}

export type VerifyChainStatus =
  | { readonly ok: true; readonly checked: number }
  | {
      readonly ok: false
      readonly brokenAtSeq: number
      readonly reason: 'PREV_HASH' | 'ROW_HASH' | 'SEQ_GAP'
    }

export interface AuditFilterOptions {
  readonly actors: ReadonlyArray<{ readonly id: string; readonly name: string }>
  readonly outlets: ReadonlyArray<{ readonly id: string; readonly name: string; readonly isActive: boolean }>
}
