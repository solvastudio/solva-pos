import { uuidId } from '~/server/db/columns'

export const APP_VERSION_SEMVER_LITERAL = '^v?\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?$'
export const PERIOD_MMYY_LITERAL = '^(0[1-9]|1[0-2])\\d{2}$'

export { stdTColumns } from '~/server/db/columns'

/**
 * Shared identity prefix for Class TC transaction child tables (SCHEMA §2.2).
 */
export function stdTCColumns() {
  return {
    id: uuidId('id').primaryKey(),
    tenantId: uuidId('tenant_id').notNull(),
  }
}
