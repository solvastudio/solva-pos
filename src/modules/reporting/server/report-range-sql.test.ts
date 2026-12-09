import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import { reportDateRangeSql } from './report-range-sql'

const dialect = new PgDialect()

function render(alias: string, ranges: Parameters<typeof reportDateRangeSql>[1]) {
  return dialect.sqlToQuery(reportDateRangeSql(alias, ranges))
}

const A = '0190f5a0-0000-7000-8000-00000000000a'
const B = '0190f5a0-0000-7000-8000-00000000000b'

describe('reportDateRangeSql', () => {
  it('is FALSE without outlets', () => {
    expect(render('s', []).sql).toBe('FALSE')
  })

  it('uses a plain BETWEEN when every outlet has the same range', () => {
    const q = render('s', [
      { outletId: A, from: '2026-11-11', to: '2026-11-17' },
      { outletId: B, from: '2026-11-11', to: '2026-11-17' },
    ])
    expect(q.sql).toBe('s.business_date BETWEEN $1::date AND $2::date')
    expect(q.params).toEqual(['2026-11-11', '2026-11-17'])
  })

  it('matches each outlet against its own range when ranges differ', () => {
    const q = render('df', [
      { outletId: A, from: '2026-11-10', to: '2026-11-16' },
      { outletId: B, from: '2026-11-11', to: '2026-11-17' },
    ])
    expect(q.sql).toContain('EXISTS')
    expect(q.sql).toContain('VALUES ($1::uuid, $2::date, $3::date), ($4::uuid, $5::date, $6::date)')
    expect(q.sql).toContain('rg.outlet_id = df.outlet_id')
    expect(q.sql).toContain('df.business_date BETWEEN rg.d_from AND rg.d_to')
    expect(q.params).toEqual([A, '2026-11-10', '2026-11-16', B, '2026-11-11', '2026-11-17'])
  })

  it('refuses an alias that is not a plain identifier', () => {
    expect(() => reportDateRangeSql('s; DROP TABLE sale', [])).toThrow()
    expect(() => reportDateRangeSql('S', [])).toThrow()
  })
})
