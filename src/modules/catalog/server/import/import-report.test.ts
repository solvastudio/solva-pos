import { describe, expect, it } from 'vitest'
import { AppError } from '~/server/error-classify'
import { CsvImportError } from '../csv/parse-csv'
import { createErrorCollector } from './catalog-csv'
import { createDuplicateRowChecker, invalidImportReport, rethrowCsvImportError } from './import-report'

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
