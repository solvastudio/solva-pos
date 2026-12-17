import type { ErrorCollector } from './catalog-csv'
import type { ImportErrorFile } from './types'

/**
 * Builds the downloadable error file: every data row with its original cells, errors filled in
 * only where the row was rejected (BR-CAT-037 item 9). Header-row problems (row 1) stay on screen.
 */
export function buildImportErrorFile(
  headers: readonly string[],
  rows: ReadonlyArray<{ rowNumber: number; raw: readonly string[] }>,
  col: ErrorCollector,
): ImportErrorFile | undefined {
  if (!rows.some((r) => col.byRow.has(r.rowNumber))) {
    return undefined
  }
  return {
    headers: [...headers],
    rows: rows.map((r) => ({
      row: r.rowNumber,
      cells: [...r.raw],
      errors: col.byRow.get(r.rowNumber) ?? [],
    })),
  }
}
