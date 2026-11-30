import { describe, expect, it } from 'vitest'
import {
  EMPTY_AUDIT_FILTERS,
  buildAuditExportUrl,
  toAuditListInput,
} from './audit-filters'

describe('admin/audit audit-filters', () => {
  it('builds list input with browser-day ISO bounds', () => {
    expect(toAuditListInput(EMPTY_AUDIT_FILTERS, null)).toEqual({
      actorUserId: null,
      outletId: null,
      entityGroup: null,
      search: null,
      riskOnly: undefined,
      fromDate: null,
      toDate: null,
      cursor: null,
      limit: 50,
    })

    const withFilters = toAuditListInput(
      { ...EMPTY_AUDIT_FILTERS, riskOnly: true, from: '2026-11-20', search: ' es teh ' },
      12,
    )
    expect(withFilters.riskOnly).toBe(true)
    expect(withFilters.fromDate).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/)
    expect(withFilters.search).toBe('es teh')
    expect(withFilters.cursor).toBe(12)
  })

  it('builds export URL only for valid <=90 day ranges', () => {
    expect(buildAuditExportUrl('/liya', EMPTY_AUDIT_FILTERS)).toBeNull()
    expect(
      buildAuditExportUrl('/liya', {
        ...EMPTY_AUDIT_FILTERS,
        from: '2026-01-01',
        to: '2026-06-01',
      }),
    ).toBeNull()

    const url = buildAuditExportUrl('/liya', {
      ...EMPTY_AUDIT_FILTERS,
      from: '2026-11-01',
      to: '2026-11-29',
      search: ' es teh ',
      riskOnly: true,
    })
    expect(url).toContain('/liya/admin/api/audit-export?from=')
    expect(url).toContain('to=')
    expect(url).toContain('search=es+teh')
    expect(url).toContain('riskOnly=1')
  })
})
