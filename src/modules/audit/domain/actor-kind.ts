import { asJsonObject, type AuditJsonValue } from './json'

export type AuditActorKind = 'USER' | 'PLATFORM' | 'SYSTEM'

function hasOperatorId(data: AuditJsonValue): boolean {
  return typeof asJsonObject(data)?.operatorId === 'string'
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
  const o = asJsonObject(data)
  if (!o) return data
  const { operatorId: _omit, ...rest } = o
  return rest
}
