import type { AuditJsonValue } from './json'

export const AUDIT_CSV_BASE_COLUMNS = [
  'chain_seq',
  'occurred_at_utc',
  'occurred_at_outlet',
  'business_date',
  'outlet',
  'actor',
  'approver',
  'group',
  'risk',
  'action',
  'entity_type',
  'entity_label',
  'entity_id',
  'field',
  'value_before',
  'value_after',
  'reason_code',
  'reason_text',
  'channel',
  'batch_id',
] as const

export const AUDIT_CSV_SENSITIVE_COLUMNS = ['ip_trunc', 'ua_family'] as const

export interface AuditCsvFieldRecord {
  readonly field: string
  readonly before: string
  readonly after: string
}

type Obj = { readonly [key: string]: AuditJsonValue }

function asObj(v: AuditJsonValue): Obj | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null
}

function cell(v: AuditJsonValue | undefined): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  return JSON.stringify(v)
}

function isListDiff(v: AuditJsonValue | undefined): boolean {
  const o = v === undefined ? null : asObj(v)
  return o !== null && Array.isArray(o.added) && Array.isArray(o.removed) && Array.isArray(o.changed)
}

function memberLabel(m: AuditJsonValue): string {
  const o = asObj(m)
  return o && typeof o.label === 'string' ? o.label : cell(m)
}

/** One record per changed field (list changes: one record per member). Never returns an empty list. */
export function auditCsvFieldRecords(before: AuditJsonValue, after: AuditJsonValue): AuditCsvFieldRecord[] {
  const b = asObj(before) ?? {}
  const a = asObj(after) ?? {}
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])]
  const records: AuditCsvFieldRecord[] = []

  for (const key of keys) {
    const av = a[key]
    if (isListDiff(av)) {
      const diff = asObj(av!)!
      for (const m of diff.added as readonly AuditJsonValue[]) {
        records.push({ field: `${key}.added`, before: '', after: memberLabel(m) })
      }
      for (const m of diff.removed as readonly AuditJsonValue[]) {
        records.push({ field: `${key}.removed`, before: memberLabel(m), after: '' })
      }
      for (const c of diff.changed as readonly AuditJsonValue[]) {
        const co = asObj(c)
        const label = co && typeof co.label === 'string' ? co.label : ''
        records.push({
          field: `${key}.changed`,
          before: `${label}: ${cell(co?.before)}`,
          after: `${label}: ${cell(co?.after)}`,
        })
      }
      continue
    }
    const bv = b[key]
    if (cell(bv) === cell(av)) continue
    records.push({ field: key, before: cell(bv), after: cell(av) })
  }

  return records.length > 0 ? records : [{ field: '', before: '', after: '' }]
}
