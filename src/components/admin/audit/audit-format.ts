import type { TFunction } from 'i18next'
import { formatMoney, toMoney, type LocaleId } from '~/lib/kernel'
import type { AuditJsonValue, AuditLogView } from '~/modules/audit/shared'

export type AuditObject = { readonly [key: string]: AuditJsonValue }

export interface AuditListDiffView {
  readonly added: readonly AuditObject[]
  readonly removed: readonly AuditObject[]
  readonly changed: ReadonlyArray<{
    readonly id: string
    readonly label: string
    readonly before: AuditObject
    readonly after: AuditObject
  }>
}

const MONEY_KEYS = new Set([
  'price',
  'variance',
  'expected_cash',
  'counted_cash',
  'grand_total',
  'amount',
])
const ENUM_CODE = /^[A-Z][A-Z0-9_]{1,39}$/

export function asObject(value: AuditJsonValue | undefined): AuditObject | null {
  return value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value)
    ? (value as AuditObject)
    : null
}

export function isListDiff(value: AuditJsonValue | undefined): boolean {
  const o = asObject(value)
  return o !== null && Array.isArray(o.added) && Array.isArray(o.removed) && Array.isArray(o.changed)
}

export function fieldLabel(t: TFunction, entityType: string, key: string): string {
  return t([`admin.audit.field.${entityType}.${key}`, `admin.audit.field.generic.${key}`], {
    defaultValue: key,
  })
}

export function entityTypeLabel(t: TFunction, entityType: string): string {
  return t(`admin.audit.entity.${entityType}`, { defaultValue: entityType })
}

export function actionLabel(t: TFunction, action: string): string {
  return t(`admin.audit.action.${action.replace(/\./g, '_')}`, { defaultValue: action })
}

export function formatAuditValue(
  t: TFunction,
  locale: LocaleId,
  key: string,
  value: AuditJsonValue | undefined,
): string {
  if (value === null || value === undefined || value === '') return t('admin.audit.value.empty')
  if (typeof value === 'boolean') return t(value ? 'admin.audit.value.yes' : 'admin.audit.value.no')
  if (typeof value === 'number') {
    if (MONEY_KEYS.has(key) && Number.isSafeInteger(value)) return formatMoney(toMoney(value), locale)
    return String(value)
  }
  if (typeof value === 'string') {
    return ENUM_CODE.test(value) ? t(`admin.audit.value.enum.${value}`, { defaultValue: value }) : value
  }
  const json = JSON.stringify(value)
  return json.length > 160 ? `${json.slice(0, 157)}...` : json
}

export function actorLabel(t: TFunction, row: AuditLogView): string {
  if (row.actorKind === 'PLATFORM') return t('admin.audit.actor.platform')
  if (row.actorKind === 'SYSTEM') return t('admin.audit.actor.system')
  return row.actorName ?? t('admin.audit.actor.unknown')
}

/** Best-effort name for legacy rows that have no `entity_label`. */
export function legacyLabel(row: AuditLogView): string | null {
  const data = asObject(row.afterData) ?? asObject(row.beforeData)
  if (!data) return null
  for (const key of ['name', 'code', 'deviceName', 'registerCode', 'email']) {
    const v = data[key]
    if (typeof v === 'string' && v.trim().length > 0) return v
  }
  return null
}

/** Label shown for the entity of a row: snapshot label, else legacy payload name, else short id. */
export function entryLabel(row: AuditLogView): string {
  return row.entityLabel ?? legacyLabel(row) ?? (row.entityId ? row.entityId.slice(0, 8) : '')
}

export interface AuditDiffRows {
  readonly simple: ReadonlyArray<{
    key: string
    before: AuditJsonValue | undefined
    after: AuditJsonValue | undefined
  }>
  readonly lists: ReadonlyArray<{ key: string; diff: AuditListDiffView }>
}

/** Splits a row's before/after into scalar field rows and per-member list diffs. */
export function diffRows(row: AuditLogView): AuditDiffRows {
  const before = asObject(row.beforeData) ?? {}
  const after = asObject(row.afterData) ?? {}
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
  const simple: Array<AuditDiffRows['simple'][number]> = []
  const lists: Array<AuditDiffRows['lists'][number]> = []
  for (const key of keys) {
    const afterValue = after[key]
    if (isListDiff(afterValue)) {
      lists.push({ key, diff: afterValue as unknown as AuditListDiffView })
    } else {
      simple.push({ key, before: before[key], after: afterValue })
    }
  }
  return { simple, lists }
}
