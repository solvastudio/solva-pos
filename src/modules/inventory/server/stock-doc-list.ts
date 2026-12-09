import { sql, type SQL } from 'drizzle-orm'
import { STOCK_DOC_DEFAULT_RANGE_DAYS, type DocDateWindow } from '~/lib/contracts/inventory'
import { defaultRangeEndingAt } from '~/lib/contracts/report-range'

/** Escapes LIKE wildcards so user text matches literally (used with ESCAPE '\'). */
export function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, (c) => `\\${c}`)
}

/** `%text%` pattern for ILIKE, or null when the search box is empty. */
export function searchPattern(q: string | undefined): string | null {
  const trimmed = (q ?? '').trim()
  return trimmed === '' ? null : `%${escapeLike(trimmed)}%`
}

/**
 * EXISTS filter: the document has a line whose SKU code or product name matches `pattern` (BR-STK-046).
 * `lineTable`/`fkColumn` come from a fixed map in the caller, never from user input.
 */
export function lineSkuMatch(
  lineTable: string,
  fkColumn: string,
  docIdColumn: SQL,
  docTenantColumn: SQL,
  pattern: string,
): SQL {
  const l = sql.identifier(lineTable)
  const fk = sql.identifier(fkColumn)
  return sql`EXISTS (
    SELECT 1 FROM ${l} l
    JOIN sku s ON s.tenant_id = l.tenant_id AND s.id = l.sku_id
    JOIN product p ON p.tenant_id = s.tenant_id AND p.id = s.product_id
    WHERE l.tenant_id = ${docTenantColumn} AND l.${fk} = ${docIdColumn}
      AND (s.sku_code ILIKE ${pattern} ESCAPE '\\' OR p.name ILIKE ${pattern} ESCAPE '\\'))`
}

export interface PagedRows<T> {
  readonly rows: readonly T[]
  readonly total: number
  /** Absent only when the caller has no outlet in scope (the list is empty by definition). */
  readonly window?: DocDateWindow
}

/**
 * Default list window: the last `STOCK_DOC_DEFAULT_RANGE_DAYS` business days ending on the LATEST of the
 * given outlet business dates. One window serves every outlet; the latest end date never hides a
 * document of an outlet whose business date lags behind (time zones differ by under one day).
 */
export function defaultDocWindow(outletToday: readonly string[], fallbackYmd: string): DocDateWindow {
  const latest = outletToday.reduce((a, b) => (b > a ? b : a), outletToday[0] ?? fallbackYmd)
  const range = defaultRangeEndingAt(latest, STOCK_DOC_DEFAULT_RANGE_DAYS)
  return { dateFrom: range.from, dateTo: range.to, defaulted: true }
}
