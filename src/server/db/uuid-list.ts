import { sql, type SQL } from 'drizzle-orm'

/**
 * `$1::uuid, $2::uuid, ...` for use inside `IN (...)` or `ARRAY[...]`.
 * An empty list produces invalid SQL, so callers check the length first.
 */
export function uuidList(ids: readonly string[]): SQL {
  return sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
}
