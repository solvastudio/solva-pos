import { ERROR_FILE_EXTRA_COLUMNS } from '../../domain/csv-columns'
import { AppError } from '~/server/error-classify'
import { normalizeCsvHeader } from '../csv/parse-csv'
import type { ErrorCollector } from './catalog-csv'

/** The outlets the actor may import for (null = every outlet); refuses when the scope was never resolved. */
export function requireOutletScope(actor: { outletIds?: readonly string[] | null }): readonly string[] | null {
  if (actor.outletIds === undefined) {
    throw new AppError('FORBIDDEN', 'Outlet scope is unknown')
  }
  return actor.outletIds
}

export interface OutletColumn {
  index: number
  header: string
  outletId: string
}

const EXTRA_COLUMN_SET = new Set<string>(ERROR_FILE_EXTRA_COLUMNS)

/**
 * Maps the unmapped headers of a matrix file to outlets by name (BR-CAT-037 item 6).
 * Unknown, duplicate, and out-of-scope outlet headers become row-1 errors; error-file columns are skipped.
 */
export function resolveOutletColumns(
  unmappedColumns: ReadonlyArray<{ index: number; header: string }>,
  outlets: ReadonlyArray<{ id: string; name: string }>,
  scopedOutletIds: readonly string[] | null,
  col: ErrorCollector,
): OutletColumn[] {
  const outletByName = new Map(outlets.map((o) => [o.name.trim().toLowerCase(), o]))
  const seenOutletIds = new Set<string>()
  const out: OutletColumn[] = []

  for (const uc of unmappedColumns) {
    if (uc.header.length === 0) continue
    if (EXTRA_COLUMN_SET.has(normalizeCsvHeader(uc.header))) continue

    const outlet = outletByName.get(uc.header.toLowerCase())
    if (!outlet) {
      col.push(1, uc.header, 'UNKNOWN_OUTLET', 'import.error.unknownOutletColumn')
      continue
    }
    if (seenOutletIds.has(outlet.id)) {
      col.push(1, uc.header, 'INVALID_FORMAT', 'import.error.duplicateColumn')
      continue
    }
    seenOutletIds.add(outlet.id)
    if (scopedOutletIds !== null && !scopedOutletIds.includes(outlet.id)) {
      col.push(1, uc.header, 'OUTLET_OUT_OF_SCOPE', 'import.error.outletOutOfScope')
      continue
    }
    out.push({ index: uc.index, header: uc.header, outletId: outlet.id })
  }
  return out
}
