import { AppError } from '~/server/error-classify'
import { CsvImportError } from '../csv/parse-csv'
import type { ErrorCollector } from './catalog-csv'
import { buildImportErrorFile } from './error-file'
import type { EntityDiffCounts, ImportReport } from './types'

/** Turns a CSV parse failure into a `VALIDATION_FAILED` error; rethrows anything else unchanged. */
export function rethrowCsvImportError(err: unknown): never {
  if (err instanceof CsvImportError) {
    throw new AppError('VALIDATION_FAILED', `${err.code}: ${err.message}`)
  }
  throw err
}

/** Preview result for a file that has row errors: no token, plus a downloadable error file. */
export function invalidImportReport(params: {
  warnings: string[]
  col: ErrorCollector
  summary: Record<string, EntityDiffCounts>
  headers: readonly string[]
  rows: ReadonlyArray<{ rowNumber: number; raw: readonly string[] }>
}): ImportReport {
  return {
    valid: false,
    warnings: params.warnings,
    errors: params.col.errors,
    totalErrors: params.col.totalErrors,
    summary: params.summary,
    errorFile: buildImportErrorFile(params.headers, params.rows, params.col),
  }
}

/**
 * Returns a checker that reports a repeated key as `DUPLICATE_ROW` on the `sku_code` column:
 * the first row is flagged once, every later row each time. The checker returns `true` for a repeat.
 */
export function createDuplicateRowChecker(col: ErrorCollector): (key: string, rowNumber: number) => boolean {
  const firstRowByKey = new Map<string, number>()
  const flaggedFirstRows = new Set<number>()
  return (key, rowNumber) => {
    const firstRow = firstRowByKey.get(key)
    if (firstRow === undefined) {
      firstRowByKey.set(key, rowNumber)
      return false
    }
    if (!flaggedFirstRows.has(firstRow)) {
      flaggedFirstRows.add(firstRow)
      col.push(firstRow, 'sku_code', 'DUPLICATE_ROW', 'import.error.duplicateRow')
    }
    col.push(rowNumber, 'sku_code', 'DUPLICATE_ROW', 'import.error.duplicateRow')
    return true
  }
}
