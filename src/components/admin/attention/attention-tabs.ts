import type { PermissionCode } from '~/modules/identity/shared'
import type { TabRule } from '~/lib/admin-nav/tabs'

export const ATTENTION_TAB_IDS = ['attention', 'gaps', 'costs', 'losses'] as const

export type AttentionTabId = (typeof ATTENTION_TAB_IDS)[number]

/** The Attention label carries a count, so it has no plain title key. */
export const ATTENTION_TAB_TITLE_KEYS: Readonly<Partial<Record<AttentionTabId, string>>> = {
  gaps: 'admin.attention.tabGaps',
  costs: 'admin.attention.tabCosts',
  losses: 'admin.attention.tabLosses',
}

/** Tab rules in display order for a member with `permissions`. */
export function buildAttentionTabRules(
  permissions: readonly PermissionCode[],
): readonly TabRule<AttentionTabId>[] {
  return [
    { id: 'attention', allowed: permissions.includes('user.manage') },
    { id: 'gaps', allowed: permissions.includes('gap.annotate') },
    { id: 'costs', allowed: permissions.includes('inventory.cost_adjust') },
    { id: 'losses', allowed: permissions.includes('inventory.view_cost') },
  ]
}
