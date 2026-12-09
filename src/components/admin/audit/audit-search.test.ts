import { describe, expect, it } from 'vitest'
import { canonicalSearchString } from '~/lib/admin-nav/canonical-search'
import { EMPTY_AUDIT_FILTERS } from './audit-filters'
import { auditSearchSchema, filtersToSearch, searchToFilters } from './audit-search'

const ACTOR = '0190f5a0-0000-7000-8000-00000000000a'

describe('auditSearchSchema', () => {
  it('has no filters for an empty search', () => {
    expect(auditSearchSchema.parse({})).toEqual({
      actorUserId: undefined,
      group: undefined,
      from: undefined,
      to: undefined,
      search: undefined,
      riskOnly: false,
      cursor: undefined,
    })
  })

  it('keeps valid values', () => {
    expect(
      auditSearchSchema.parse({
        actorUserId: ACTOR,
        group: 'CATALOG',
        from: '2026-11-01',
        to: '2026-11-07',
        search: ' es teh ',
        riskOnly: 'true',
        cursor: '71',
      }),
    ).toMatchObject({
      actorUserId: ACTOR,
      group: 'CATALOG',
      from: '2026-11-01',
      to: '2026-11-07',
      search: 'es teh',
      riskOnly: true,
      cursor: 71,
    })
  })

  it('drops invalid values', () => {
    const parsed = auditSearchSchema.parse({
      actorUserId: 'not-a-uuid',
      group: 'NOPE',
      from: '2026-13-40',
      search: '   ',
      cursor: '-5',
    })
    expect(parsed.actorUserId).toBeUndefined()
    expect(parsed.group).toBeUndefined()
    expect(parsed.from).toBeUndefined()
    expect(parsed.search).toBeUndefined()
    expect(parsed.cursor).toBeUndefined()
  })

  it('allows a date on its own', () => {
    const parsed = auditSearchSchema.parse({ from: '2026-11-01' })
    expect(parsed.from).toBe('2026-11-01')
    expect(parsed.to).toBeUndefined()
  })

  it('caps the search text at 100 characters', () => {
    expect(auditSearchSchema.parse({ search: 'x'.repeat(150) }).search).toHaveLength(100)
  })

  it('is idempotent through the canonical query string', () => {
    const defaults = auditSearchSchema.parse({})
    const parsed = auditSearchSchema.parse({ group: 'CATALOG', riskOnly: '1', cursor: '71', junk: 'x' })
    const qs = canonicalSearchString(parsed, defaults)
    expect(qs).toBe('group=CATALOG&riskOnly=true&cursor=71')
    expect(auditSearchSchema.parse(Object.fromEntries(new URLSearchParams(qs)))).toEqual(parsed)
  })
})

describe('search <-> filters', () => {
  it('round-trips and never carries the cursor or the outlet', () => {
    const search = auditSearchSchema.parse({ group: 'CATALOG', search: 'es', riskOnly: 'true', cursor: '71' })
    const filters = searchToFilters(search, 'outlet-1')
    expect(filters).toEqual({ ...EMPTY_AUDIT_FILTERS, group: 'CATALOG', search: 'es', riskOnly: true, outletId: 'outlet-1' })
    const next = filtersToSearch(filters)
    expect(next).toEqual({
      actorUserId: undefined,
      group: 'CATALOG',
      from: undefined,
      to: undefined,
      search: 'es',
      riskOnly: true,
    })
    expect('cursor' in next).toBe(false)
    expect('outletId' in next).toBe(false)
  })

  it('turns empty filters into an empty search', () => {
    expect(Object.values(filtersToSearch(EMPTY_AUDIT_FILTERS)).every((v) => v === undefined)).toBe(true)
  })
})
