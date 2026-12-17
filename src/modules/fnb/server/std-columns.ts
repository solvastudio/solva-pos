import { sql } from 'drizzle-orm'
import { isoTimestamptz, moneyBigint, uuidId } from '~/server/db/columns'

export const FNB_APP_VERSION_SEMVER_LITERAL = '^v?\\d+\\.\\d+\\.\\d+(?:[-+][0-9A-Za-z.+-]+)?$'
export const FNB_TABLE_CODE_LITERAL = '^[A-Za-z0-9\\-_.]{1,10}$'

/**
 * Standard Class M columns for F&B master tables synced in master feeds (`fnb_table`).
 */
export function stdFnbMColumns() {
  return {
    id: uuidId('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuidId('tenant_id').notNull(),
    version: moneyBigint('version').notNull(),
    createdAt: isoTimestamptz('created_at').notNull().default(sql`now()`),
    updatedAt: isoTimestamptz('updated_at').notNull().default(sql`now()`),
    createdBy: uuidId('created_by'),
    updatedBy: uuidId('updated_by'),
    deletedAt: isoTimestamptz('deleted_at'),
  }
}

export { stdTColumns as stdFnbTColumns } from '~/server/db/columns'
