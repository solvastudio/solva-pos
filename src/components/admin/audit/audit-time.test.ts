import { describe, expect, it } from 'vitest'
import {
  formatBrowserDateTime,
  isExportRangeValid,
  localDayEndIso,
  localDayStartIso,
} from './audit-time'

describe('admin/audit audit-time', () => {
  it('1-3. formats UTC instant in the requested zone and preserves invalid input', () => {
    const wib = formatBrowserDateTime('2026-11-27T05:47:00.000Z', 'id-ID', 'Asia/Jakarta')
    expect(wib).toContain('27/11/2026')
    expect(wib).toContain('12.47')

    const wita = formatBrowserDateTime('2026-11-27T05:47:00.000Z', 'id-ID', 'Asia/Makassar')
    expect(wita).toContain('13.47')

    expect(formatBrowserDateTime('not-a-date', 'id-ID', 'Asia/Jakarta')).toBe('not-a-date')
  })

  it('4-5. builds local day start/end bounds and rejects invalid day formats', () => {
    const start = localDayStartIso('2026-11-27')
    const end = localDayEndIso('2026-11-27')
    expect(start).not.toBeNull()
    expect(end).not.toBeNull()
    expect(Date.parse(end!) - Date.parse(start!)).toBe(86_399_999)
    expect(localDayStartIso('27-11-2026')).toBeNull()
  })

  it('6. validates export date range up to 90 days', () => {
    expect(isExportRangeValid('2026-11-01', '2026-11-29')).toBe(true)
    expect(isExportRangeValid('2026-01-01', '2026-06-01')).toBe(false)
    expect(isExportRangeValid('2026-11-29', '2026-11-01')).toBe(false)
    expect(isExportRangeValid('', '2026-11-01')).toBe(false)
  })
})
