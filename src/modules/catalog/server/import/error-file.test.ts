import { describe, expect, it } from 'vitest'
import { createErrorCollector } from './catalog-csv'
import { buildImportErrorFile } from './error-file'
import { MAX_REPORTED_ROW_ERRORS } from './types'

describe('buildImportErrorFile', () => {
  it('returns undefined when there are no errors', () => {
    const col = createErrorCollector()
    expect(buildImportErrorFile(['sku_code'], [{ rowNumber: 2, raw: ['A'] }], col)).toBeUndefined()
  })

  it('returns undefined when only the header row has errors', () => {
    const col = createErrorCollector()
    col.push(1, 'Kutaa', 'UNKNOWN_OUTLET', 'import.error.unknownOutletColumn')
    expect(buildImportErrorFile(['sku_code'], [{ rowNumber: 2, raw: ['A'] }], col)).toBeUndefined()
  })

  it('keeps every data row, with errors only on rejected rows, and skips header row errors', () => {
    const col = createErrorCollector()
    col.push(1, 'Kutaa', 'UNKNOWN_OUTLET', 'import.error.unknownOutletColumn')
    col.push(3, 'sku_code', 'REQUIRED', 'import.error.required')
    col.push(3, 'default_price', 'INVALID_FORMAT', 'import.error.invalidFormat')

    const file = buildImportErrorFile(
      ['sku_code', 'default_price'],
      [
        { rowNumber: 2, raw: ['A', '1000'] },
        { rowNumber: 3, raw: ['', 'abc'] },
      ],
      col,
    )

    expect(file).toEqual({
      headers: ['sku_code', 'default_price'],
      rows: [
        { row: 2, cells: ['A', '1000'], errors: [] },
        {
          row: 3,
          cells: ['', 'abc'],
          errors: [
            { column: 'sku_code', messageKey: 'import.error.required' },
            { column: 'default_price', messageKey: 'import.error.invalidFormat' },
          ],
        },
      ],
    })
  })

  it('includes all rejected rows beyond MAX_REPORTED_ROW_ERRORS', () => {
    const col = createErrorCollector()
    const rows: Array<{ rowNumber: number; raw: string[] }> = []
    for (let i = 0; i < 250; i += 1) {
      const rn = i + 2
      rows.push({ rowNumber: rn, raw: [`SKU-${i}`] })
      col.push(rn, 'sku_code', 'UNKNOWN_SKU', 'import.error.unknownSku')
    }

    const file = buildImportErrorFile(['sku_code'], rows, col)
    expect(col.errors).toHaveLength(MAX_REPORTED_ROW_ERRORS)
    expect(col.totalErrors).toBe(250)
    expect(file?.rows).toHaveLength(250)
  })
})
