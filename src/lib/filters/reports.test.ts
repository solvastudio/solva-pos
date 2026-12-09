import { describe, expect, it } from 'vitest'
import {
  purchasesReportSearchSchema,
  salesReportSearchSchema,
  shiftsReportSearchSchema,
  validateReportRangeInput,
} from './reports'

describe('report search schemas', () => {
  it('uses defaults and no dates for an empty search', () => {
    expect(salesReportSearchSchema.parse({})).toEqual({
      from: undefined,
      to: undefined,
      groupBy: 'DAY',
    })
    expect(purchasesReportSearchSchema.parse({}).by).toBe('SUPPLIER')
    expect(shiftsReportSearchSchema.parse({})).toEqual({ from: undefined, to: undefined })
  })

  it('keeps a usable range and grouping', () => {
    expect(
      salesReportSearchSchema.parse({ from: '2026-11-01', to: '2026-11-07', groupBy: 'WEEK' }),
    ).toEqual({ from: '2026-11-01', to: '2026-11-07', groupBy: 'WEEK' })
    expect(purchasesReportSearchSchema.parse({ by: 'SKU' }).by).toBe('SKU')
  })

  it('drops both dates when only one is given', () => {
    expect(shiftsReportSearchSchema.parse({ from: '2026-11-01' })).toEqual({
      from: undefined,
      to: undefined,
    })
    expect(shiftsReportSearchSchema.parse({ to: '2026-11-01' })).toEqual({
      from: undefined,
      to: undefined,
    })
  })

  it('drops both dates when malformed, impossible, inverted, or longer than 366 days', () => {
    const empty = { from: undefined, to: undefined }
    expect(shiftsReportSearchSchema.parse({ from: 'abc', to: '2026-11-01' })).toEqual(empty)
    expect(shiftsReportSearchSchema.parse({ from: '2026-02-30', to: '2026-03-01' })).toEqual(empty)
    expect(shiftsReportSearchSchema.parse({ from: '2026-11-18', to: '2026-11-17' })).toEqual(empty)
    expect(shiftsReportSearchSchema.parse({ from: '2025-01-01', to: '2026-01-03' })).toEqual(empty)
  })

  it('accepts exactly 366 days', () => {
    expect(shiftsReportSearchSchema.parse({ from: '2028-01-01', to: '2028-12-31' })).toEqual({
      from: '2028-01-01',
      to: '2028-12-31',
    })
  })

  it('falls back for an unknown grouping', () => {
    expect(salesReportSearchSchema.parse({ groupBy: 'YEAR' }).groupBy).toBe('DAY')
    expect(purchasesReportSearchSchema.parse({ by: 'X' }).by).toBe('SUPPLIER')
  })

  it('ignores numeric or non-string values for dates', () => {
    expect(shiftsReportSearchSchema.parse({ from: 20261101, to: 20261107 })).toEqual({
      from: undefined,
      to: undefined,
    })
  })
})

describe('validateReportRangeInput', () => {
  it('accepts both empty and a valid range', () => {
    expect(validateReportRangeInput('', '')).toBeNull()
    expect(validateReportRangeInput('2026-11-01', '2026-11-07')).toBeNull()
    expect(validateReportRangeInput('2026-11-07', '2026-11-07')).toBeNull()
  })

  it('asks for the missing date', () => {
    expect(validateReportRangeInput('2026-11-01', '')).toEqual({
      field: 'to',
      messageKey: 'admin.report.rangeBothRequired',
    })
    expect(validateReportRangeInput('', '2026-11-01')).toEqual({
      field: 'from',
      messageKey: 'admin.report.rangeBothRequired',
    })
  })

  it('rejects an inverted range on the end date', () => {
    expect(validateReportRangeInput('2026-11-08', '2026-11-07')).toEqual({
      field: 'to',
      messageKey: 'admin.report.rangeInverted',
    })
  })

  it('rejects a range longer than 366 days on the end date', () => {
    expect(validateReportRangeInput('2025-01-01', '2026-01-03')).toEqual({
      field: 'to',
      messageKey: 'admin.report.rangeTooLong',
    })
  })

  it('rejects an impossible date', () => {
    expect(validateReportRangeInput('2026-02-30', '2026-03-01')?.field).toBe('from')
  })
})
