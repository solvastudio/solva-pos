import type { AuditGroup } from '~/modules/audit/shared'
import { isExportRangeValid, localDayEndIso, localDayStartIso } from './audit-time'

export interface AuditFiltersState {
  actorUserId: string
  outletId: string
  group: string
  from: string
  to: string
  search: string
  riskOnly: boolean
}

export const EMPTY_AUDIT_FILTERS: AuditFiltersState = {
  actorUserId: '',
  outletId: '',
  group: '',
  from: '',
  to: '',
  search: '',
  riskOnly: false,
}

/** Input for `listAuditFn`; days become UTC instants using the browser time zone. */
export function toAuditListInput(f: AuditFiltersState, cursor: number | null, limit = 50) {
  return {
    actorUserId: f.actorUserId || null,
    outletId: f.outletId || null,
    entityGroup: (f.group || null) as AuditGroup | null,
    search: f.search.trim() || null,
    riskOnly: f.riskOnly ? true : undefined,
    fromDate: f.from ? localDayStartIso(f.from) : null,
    toDate: f.to ? localDayEndIso(f.to) : null,
    cursor,
    limit,
  }
}

/** URL of the streaming CSV export, or `null` when the range is missing or longer than 90 days. */
export function buildAuditExportUrl(basePath: string, f: AuditFiltersState): string | null {
  if (!isExportRangeValid(f.from, f.to)) return null
  const params = new URLSearchParams()
  params.set('from', localDayStartIso(f.from)!)
  params.set('to', localDayEndIso(f.to)!)
  if (f.actorUserId) params.set('actorUserId', f.actorUserId)
  if (f.outletId) params.set('outletId', f.outletId)
  if (f.group) params.set('group', f.group)
  if (f.search.trim()) params.set('search', f.search.trim())
  if (f.riskOnly) params.set('riskOnly', '1')
  return `${basePath}/admin/api/audit-export?${params.toString()}`
}
