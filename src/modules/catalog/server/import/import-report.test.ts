import { describe, expect, it } from 'vitest'
import { AppError } from '~/server/error-classify'
import { CsvImportError } from '../csv/parse-csv'
import { createErrorCollector } from './catalog-csv'
import {
  countModeMismatchRows,
  createDuplicateRowChecker,
  groupImportErrors,
  invalidImportReport,
  rethrowCsvImportError,
} from './import-report'

describe('import-report helpers', () => {
  it('maps CSV parse errors to VALIDATION_FAILED and rethrows other errors unchanged', () => {
    let caught: unknown
    try {
      rethrowCsvImportError(new CsvImportError('EMPTY_FILE', 'File is empty'))
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(AppError)
    expect((caught as AppError).code).toBe('VALIDATION_FAILED')
    expect((caught as AppError).message).toBe('EMPTY_FILE: File is empty')

    const other = new Error('boom')
    expect(() => rethrowCsvImportError(other)).toThrow(other)
  })

  it('sends an i18n key for a file that is not UTF-8', () => {
    let caught: unknown
    try {
      rethrowCsvImportError(new CsvImportError('INVALID_ENCODING', 'not UTF-8', { line: '7' }))
    } catch (err) {
      caught = err
    }
    expect(caught).toMatchObject({ message: 'admin.import.notUtf8', meta: { params: { line: '7' } } })
  })

  it('flags the first row once and every repeat as DUPLICATE_ROW', () => {
    const col = createErrorCollector()
    const isDuplicate = createDuplicateRowChecker(col)

    expect(isDuplicate('a', 2)).toBe(false)
    expect(isDuplicate('b', 3)).toBe(false)
    expect(isDuplicate('a', 4)).toBe(true)
    expect(isDuplicate('a', 5)).toBe(true)

    expect(col.errors.map((e) => e.row)).toEqual([2, 4, 5])
    expect(col.errors.every((e) => e.code === 'DUPLICATE_ROW' && e.column === 'sku_code')).toBe(true)
  })

  it('builds an invalid report with the collected errors and an error file', () => {
    const col = createErrorCollector()
    col.push(2, 'sku_code', 'REQUIRED', 'import.error.required')
    const summary = { price_entry: { create: 0, update: 0, unchanged: 0 } }

    const report = invalidImportReport({
      warnings: ['w1'],
      col,
      summary,
      headers: ['sku_code'],
      rows: [{ rowNumber: 2, raw: [''] }],
    })

    expect(report.valid).toBe(false)
    expect(report.token).toBeUndefined()
    expect(report.warnings).toEqual(['w1'])
    expect(report.totalErrors).toBe(1)
    expect(report.errors).toEqual(col.errors)
    expect(report.summary).toBe(summary)
    expect(report.errorFile).toBeDefined()
  })
})

describe('mode mismatch count (BR-CAT-037 item 2)', () => {
  it('counts distinct rows whose errors say the data exists (add) or is missing (update)', () => {
    const col = createErrorCollector()
    col.push(2, 'product_code', 'PRODUCT_EXISTS', 'import.error.productExists')
    col.push(2, 'base_uom', 'UNKNOWN_UOM', 'import.error.unitMissing')
    col.push(3, 'product_code', 'PRODUCT_EXISTS', 'import.error.productExists')
    col.push(4, 'category', 'REQUIRED', 'import.error.required')
    col.push(5, 'product_code', 'UNKNOWN_PRODUCT', 'import.error.unknownProduct')

    expect(countModeMismatchRows(col, 'add')).toBe(2)
    expect(countModeMismatchRows(col, 'update')).toBe(1)
  })

  it('adds modeMismatch to an invalid report only when some row mismatches', () => {
    const col = createErrorCollector()
    col.push(2, 'product_code', 'PRODUCT_EXISTS', 'import.error.productExists')
    const withMode = invalidImportReport({
      warnings: [],
      col,
      summary: {},
      headers: ['product_code'],
      rows: [{ rowNumber: 2, raw: ['KP-1'] }],
      mode: 'add',
    })
    expect(withMode.modeMismatch).toEqual({ mode: 'add', rowCount: 1 })

    const noMode = invalidImportReport({
      warnings: [],
      col,
      summary: {},
      headers: ['product_code'],
      rows: [{ rowNumber: 2, raw: ['KP-1'] }],
    })
    expect(noMode.modeMismatch).toBeUndefined()

    const other = createErrorCollector()
    other.push(2, 'category', 'REQUIRED', 'import.error.required')
    const noMismatch = invalidImportReport({
      warnings: [],
      col: other,
      summary: {},
      headers: ['category'],
      rows: [{ rowNumber: 2, raw: [''] }],
      mode: 'add',
    })
    expect(noMismatch.modeMismatch).toBeUndefined()
  })
})

describe('groupImportErrors (BR-CAT-055)', () => {
  it('counts every row per cause, beyond the 200 listed errors, largest first', () => {
    const col = createErrorCollector()
    for (let row = 2; row <= 251; row += 1) {
      col.push(row, 'barcode', 'DUPLICATE_BARCODE', 'import.error.duplicateBarcode')
    }
    for (let row = 2; row <= 301; row += 1) {
      col.push(row, 'base_uom', 'UNKNOWN_UOM', 'import.error.unitMissing', { unit: 'pcs' })
    }
    col.push(2, 'base_uom', 'UNKNOWN_UOM', 'import.error.unitMissing', { unit: 'dus' })

    expect(groupImportErrors(col)).toEqual([
      {
        column: 'base_uom',
        messageKey: 'import.error.unitMissing',
        params: { unit: 'pcs' },
        rowCount: 300,
        exampleRows: [2, 3, 4, 5, 6],
      },
      {
        column: 'barcode',
        messageKey: 'import.error.duplicateBarcode',
        rowCount: 250,
        exampleRows: [2, 3, 4, 5, 6],
      },
      {
        column: 'base_uom',
        messageKey: 'import.error.unitMissing',
        params: { unit: 'dus' },
        rowCount: 1,
        exampleRows: [2],
      },
    ])
  })

  it('counts a row once even when one cell fails twice for the same reason', () => {
    const col = createErrorCollector()
    col.push(2, 'barcode', 'INVALID_FORMAT', 'import.error.scientificNotation')
    col.push(2, 'barcode', 'INVALID_FORMAT', 'import.error.scientificNotation')

    expect(groupImportErrors(col)[0]!.rowCount).toBe(1)
  })
})
