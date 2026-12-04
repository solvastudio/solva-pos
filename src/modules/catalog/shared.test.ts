import { describe, expect, it } from 'vitest'
import { barcodeTextSchema } from './shared'

describe('barcodeTextSchema (BR-CAT-035)', () => {
  it('rejects the CSV barcode separator so an export re-imports unchanged', () => {
    expect(barcodeTextSchema.safeParse(' 8991001000002 ').data).toBe('8991001000002')
    const res = barcodeTextSchema.safeParse('AB|12')
    expect(res.success).toBe(false)
    expect(res.error?.issues[0]?.message).toBe('admin.catalog.barcodeSeparatorNotAllowed')
  })
})
