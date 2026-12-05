import { toCsv } from '~/lib/format/csv'
import { ERROR_FILE_EXTRA_COLUMNS, type ImportErrorFile } from '~/modules/catalog/shared'

/**
 * Builds the downloadable error CSV: original cells plus `error_column` and `error_message`
 * (translated, several errors joined by "; "). Re-importable after fixing (BR-CAT-037 item 9).
 */
export function buildErrorFileCsv(
  file: ImportErrorFile,
  translate: (messageKey: string) => string,
): string {
  const headers = [...file.headers, ...ERROR_FILE_EXTRA_COLUMNS]
  const rows = file.rows.map((r) => {
    const cells = file.headers.map((_, i) => r.cells[i] ?? '')
    const columns = r.errors.map((e) => e.column).join('; ')
    const messages = r.errors.map((e) => translate(e.messageKey)).join('; ')
    return [...cells, columns, messages]
  })
  return toCsv(rows, headers)
}
