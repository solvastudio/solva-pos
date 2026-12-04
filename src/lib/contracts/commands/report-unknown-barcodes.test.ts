import { describe, expect, it } from 'vitest'
import { ZodError } from 'zod'
import { parseCommandPayload } from './index'
import { ReportUnknownBarcodesPayloadV1 } from './report-unknown-barcodes'

describe('contracts/commands/ReportUnknownBarcodes v1', () => {
  it('accepts 1..200 entries with positive counts', () => {
    const ok = ReportUnknownBarcodesPayloadV1.parse({ entries: [{ barcode: '8991001000002', count: 3 }] })
    expect(ok.entries[0]!.count).toBe(3)
    const viaRegistry = parseCommandPayload('ReportUnknownBarcodes', 1, {
      entries: [{ barcode: 'ABC-1', count: 1 }],
    })
    expect(viaRegistry).toEqual({ entries: [{ barcode: 'ABC-1', count: 1 }] })
  })

  it('rejects empty lists, too many entries, bad counts and long barcodes', () => {
    expect(() => ReportUnknownBarcodesPayloadV1.parse({ entries: [] })).toThrow(ZodError)
    const many = Array.from({ length: 201 }, (_, i) => ({ barcode: String(i + 1), count: 1 }))
    expect(() => ReportUnknownBarcodesPayloadV1.parse({ entries: many })).toThrow(ZodError)
    expect(() => ReportUnknownBarcodesPayloadV1.parse({ entries: [{ barcode: '1', count: 0 }] })).toThrow(ZodError)
    expect(() =>
      ReportUnknownBarcodesPayloadV1.parse({ entries: [{ barcode: '9'.repeat(65), count: 1 }] }),
    ).toThrow(ZodError)
    expect(() =>
      ReportUnknownBarcodesPayloadV1.parse({ entries: [{ barcode: '1', count: 1, extra: true }] }),
    ).toThrow(ZodError)
  })
})
