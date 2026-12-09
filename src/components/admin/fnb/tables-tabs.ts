import type { PermissionCode } from '~/modules/identity/shared'
import type { TabRule } from '~/lib/admin-nav/tabs'

export const TABLES_TAB_IDS = ['master', 'bills'] as const

export type TablesTabId = (typeof TABLES_TAB_IDS)[number]

export const TABLES_TAB_TITLE_KEYS: Readonly<Record<TablesTabId, string>> = {
  master: 'admin.tables.masterTab',
  bills: 'admin.tables.anomalyTab',
}

/** Tab rules in display order; the bill anomaly tab needs the report permission. */
export function buildTablesTabRules(
  permissions: readonly PermissionCode[],
): readonly TabRule<TablesTabId>[] {
  return [{ id: 'master' }, { id: 'bills', allowed: permissions.includes('report.view') }]
}
