import { z } from 'zod'
import { reportRangeShape } from '~/lib/filters/reports'
import { AUDIT_GROUPS, type AuditGroup } from '~/modules/audit/shared'
import type { AuditFiltersState } from './audit-filters'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function cleanUuid(val: unknown): string | undefined {
  return typeof val === 'string' && UUID_RE.test(val) ? val : undefined
}

function cleanText(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined
  const trimmed = val.trim().slice(0, 100)
  return trimmed.length > 0 ? trimmed : undefined
}

function cleanBoolean(val: unknown): boolean {
  return val === true || val === 'true' || val === '1'
}

function cleanCursor(val: unknown): number | undefined {
  const n = typeof val === 'string' ? Number(val) : typeof val === 'number' ? val : Number.NaN
  return Number.isSafeInteger(n) && n > 0 ? n : undefined
}

/**
 * Search of the audit page. The outlet filter is not here (it stays local state); `cursor` is the
 * `chain_seq` the page starts below (keyset pagination, newest first). A date can be given alone.
 */
export const auditSearchSchema = z.object({
  actorUserId: z.preprocess(cleanUuid, z.string().optional()),
  group: z.preprocess(
    (v) => ((AUDIT_GROUPS as readonly unknown[]).includes(v) ? v : undefined),
    z.enum(AUDIT_GROUPS).optional(),
  ),
  ...reportRangeShape,
  search: z.preprocess(cleanText, z.string().max(100).optional()),
  riskOnly: z.preprocess(cleanBoolean, z.boolean()).default(false),
  cursor: z.preprocess(cleanCursor, z.number().int().positive().optional()),
})

export type AuditSearch = z.output<typeof auditSearchSchema>

/** The filter state the UI works with: URL search plus the locally kept outlet. */
export function searchToFilters(search: AuditSearch, outletId: string): AuditFiltersState {
  return {
    actorUserId: search.actorUserId ?? '',
    outletId,
    group: search.group ?? '',
    from: search.from ?? '',
    to: search.to ?? '',
    search: search.search ?? '',
    riskOnly: search.riskOnly,
  }
}

/** URL search for a filter state: empty and default values are `undefined`; the cursor is never carried over. */
export function filtersToSearch(f: AuditFiltersState) {
  const text = f.search.trim()
  return {
    actorUserId: f.actorUserId || undefined,
    group: (f.group || undefined) as AuditGroup | undefined,
    from: f.from || undefined,
    to: f.to || undefined,
    search: text || undefined,
    riskOnly: f.riskOnly ? true : undefined,
  }
}
