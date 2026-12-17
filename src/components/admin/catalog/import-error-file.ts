import { toCsv } from '~/lib/format/csv'
import {
  CSV_IMPORT_MAX_CELL_LENGTH,
  ERROR_FILE_EXTRA_COLUMNS,
  type ImportErrorFile,
  type ImportErrorParams,
} from '~/modules/catalog/shared'

/**
 * Builds the downloadable error CSV: original cells plus `error_column` and `error_message`
 * (translated, several errors joined by "; "). Re-importable after fixing (BR-CAT-037 item 9).
 */
export function buildErrorFileCsv(
  file: ImportErrorFile,
  translate: (messageKey: string, params?: ImportErrorParams) => string,
): string {
  // Drop the error columns of an earlier round, or they pile up and exceed the parser's column limit.
  const extra: readonly string[] = ERROR_FILE_EXTRA_COLUMNS
  const kept = [...file.headers.entries()].filter(([, h]) => !extra.includes(h.toLowerCase()))
  const headers = [...kept.map(([, h]) => h), ...ERROR_FILE_EXTRA_COLUMNS]
  const rows = file.rows.map((r) => {
    const cells = kept.map(([i]) => r.cells[i] ?? '')
    const columns = r.errors.map((e) => e.column).join('; ')
    // The file is uploaded again after fixing, so this cell must pass the parser's length limit.
    const messages = [...new Set(r.errors.map((e) => translate(e.messageKey, e.params)))]
      .join('; ')
      .slice(0, CSV_IMPORT_MAX_CELL_LENGTH)
    return [...cells, columns, messages]
  })
  return toCsv(rows, headers)
}
