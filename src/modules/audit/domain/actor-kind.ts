import type { AuditJsonValue } from './json'

export type AuditActorKind = 'USER' | 'PLATFORM' | 'SYSTEM'

function hasOperatorId(data: AuditJsonValue): boolean {
  return (
    data !== null &&
    typeof data === 'object' &&
    !Array.isArray(data) &&
    typeof (data as { readonly [k: string]: AuditJsonValue }).operatorId === 'string'
  )
}

/** Who is shown as the actor when there is no user: platform operator or system. */
export function actorKindOf(input: {
  actorUserId: string | null
  channel: string | null
  beforeData: AuditJsonValue
  afterData: AuditJsonValue
}): AuditActorKind {
  if (input.actorUserId) return 'USER'
  if (input.channel === 'PLATFORM') return 'PLATFORM'
  if (hasOperatorId(input.beforeData) || hasOperatorId(input.afterData)) return 'PLATFORM'
  return 'SYSTEM'
}

/** Returns the payload without the top-level `operatorId` key (viewers without `audit.view_sensitive`). */
export function maskOperatorId(data: AuditJsonValue): AuditJsonValue {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return data
  const { operatorId: _omit, ...rest } = data as { readonly [k: string]: AuditJsonValue }
  return rest
}
