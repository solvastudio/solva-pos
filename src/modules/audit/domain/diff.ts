import type { AuditVerb } from './actions'
import { canonicalJson } from './canonical'
import type { AuditJsonValue } from './json'

/** Flat object of tracked fields. References are already resolved to human names by the entity spec. */
export type AuditSnapshot = Readonly<Record<string, AuditJsonValue>>

export interface AuditListMember {
  readonly id: string
  readonly label: string
  readonly [attr: string]: AuditJsonValue
}

export interface AuditListDiff {
  readonly added: readonly AuditListMember[]
  readonly removed: readonly AuditListMember[]
  readonly changed: ReadonlyArray<{
    readonly id: string
    readonly label: string
    readonly before: Readonly<Record<string, AuditJsonValue>>
    readonly after: Readonly<Record<string, AuditJsonValue>>
  }>
}

export interface ComputedDiff {
  readonly before: Record<string, AuditJsonValue> | null
  readonly after: Record<string, AuditJsonValue> | null
  readonly changedKeys: readonly string[]
}

export interface ComputeAuditDiffInput {
  readonly verb: AuditVerb
  /** Snapshot keys whose value is an array of `AuditListMember` (diffed per member). */
  readonly listKeys?: readonly string[]
  readonly before: AuditSnapshot | null
  readonly after: AuditSnapshot | null
}

function same(a: unknown, b: unknown): boolean {
  return canonicalJson(a ?? null) === canonicalJson(b ?? null)
}

function asMembers(value: AuditJsonValue | undefined): AuditListMember[] {
  if (!Array.isArray(value)) return []
  return (value as readonly AuditJsonValue[]).filter(
    (m): m is AuditListMember =>
      m !== null &&
      typeof m === 'object' &&
      !Array.isArray(m) &&
      typeof (m as { id?: unknown }).id === 'string' &&
      typeof (m as { label?: unknown }).label === 'string',
  )
}

function diffList(
  beforeValue: AuditJsonValue | undefined,
  afterValue: AuditJsonValue | undefined,
): AuditListDiff | null {
  const before = new Map(asMembers(beforeValue).map((m) => [m.id, m]))
  const after = new Map(asMembers(afterValue).map((m) => [m.id, m]))

  const added = [...after.values()].filter((m) => !before.has(m.id))
  const removed = [...before.values()].filter((m) => !after.has(m.id))
  const changed: Array<AuditListDiff['changed'][number]> = []

  for (const [id, a] of after) {
    const b = before.get(id)
    if (!b) continue
    const keys = new Set([...Object.keys(a), ...Object.keys(b)])
    keys.delete('id')
    const beforeAttrs: Record<string, AuditJsonValue> = {}
    const afterAttrs: Record<string, AuditJsonValue> = {}
    for (const key of keys) {
      if (!same(a[key], b[key])) {
        beforeAttrs[key] = b[key] ?? null
        afterAttrs[key] = a[key] ?? null
      }
    }
    if (Object.keys(afterAttrs).length > 0) {
      changed.push({ id, label: a.label, before: beforeAttrs, after: afterAttrs })
    }
  }

  if (added.length === 0 && removed.length === 0 && changed.length === 0) return null
  return { added, removed, changed }
}

/**
 * Pure diff between two snapshots.
 * - `created`: `after` is the full snapshot, `before` is null.
 * - `deleted`: `before` is the full snapshot, `after` is null.
 * - `updated`: only changed keys; list keys become `{added, removed, changed}` under `after`;
 *   returns `null` when nothing changed (no audit entry must be written).
 */
export function computeAuditDiff(input: ComputeAuditDiffInput): ComputedDiff | null {
  if (input.verb === 'created') {
    if (!input.after) throw new RangeError('created requires an after snapshot')
    return { before: null, after: { ...input.after }, changedKeys: Object.keys(input.after) }
  }
  if (input.verb === 'deleted') {
    if (!input.before) throw new RangeError('deleted requires a before snapshot')
    return { before: { ...input.before }, after: null, changedKeys: Object.keys(input.before) }
  }
  if (!input.before || !input.after) {
    throw new RangeError('updated requires before and after snapshots')
  }

  const listKeys = new Set(input.listKeys ?? [])
  const before: Record<string, AuditJsonValue> = {}
  const after: Record<string, AuditJsonValue> = {}
  const keys = new Set([...Object.keys(input.before), ...Object.keys(input.after)])

  for (const key of keys) {
    if (listKeys.has(key)) {
      const diff = diffList(input.before[key], input.after[key])
      if (diff) after[key] = diff as unknown as AuditJsonValue
      continue
    }
    if (!same(input.before[key], input.after[key])) {
      before[key] = input.before[key] ?? null
      after[key] = input.after[key] ?? null
    }
  }

  const changedKeys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
  if (changedKeys.length === 0) return null
  return {
    before: Object.keys(before).length > 0 ? before : null,
    after: Object.keys(after).length > 0 ? after : null,
    changedKeys,
  }
}
