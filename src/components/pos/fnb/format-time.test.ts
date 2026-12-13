import { describe, expect, it } from 'vitest'
import { formatTimeHhMm } from './TableCard'

describe('formatTimeHhMm', () => {
  it('shows the outlet zone, whatever zone the device is set to', () => {
    const iso = '2026-11-24T06:05:00.000Z'
    expect(formatTimeHhMm(iso, 'Asia/Jakarta')).toBe('13.05')
    expect(formatTimeHhMm(iso, 'Asia/Makassar')).toBe('14.05')
    expect(formatTimeHhMm('2026-11-24T16:00:00.000Z', 'Asia/Makassar')).toBe('00.00')
    expect(formatTimeHhMm(null, 'Asia/Makassar')).toBe('')
  })
})
