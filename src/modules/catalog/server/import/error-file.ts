import type { ErrorCollector } from './catalog-csv'
import type { ImportErrorFile } from './types'

/**
 * Builds the downloadable error file: every rejected data row with its original cells.
 * Header-row problems (row 1) stay in the on-screen error table only.
 */
export function buildImportErrorFile(
  headers: readonly string[],
  rows: ReadonlyArray<{ rowNumber: number; raw: readonly string[] }>,
  col: ErrorCollector,
): ImportErrorFile | undefined {
  if (col.byRow.size === 0) {
    return undefined
  }
  const out: ImportErrorFile = { headers: [...headers], rows: [] }
  for (const r of rows) {
    const errs = col.byRow.get(r.rowNumber)
    if (errs) {
      out.rows.push({ row: r.rowNumber, cells: [...r.raw], errors: errs })
    }
  }
  return out
}
