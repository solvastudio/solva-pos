import type { PermissionCode } from '~/modules/identity/shared'
import type { TabRule } from '~/lib/admin-nav/tabs'

export const ATTENTION_TAB_IDS = ['attention', 'gaps'] as const

export type AttentionTabId = (typeof ATTENTION_TAB_IDS)[number]

/** Only the Gaps tab has a plain label; the Attention label carries a count. */
export const ATTENTION_TAB_TITLE_KEYS: Readonly<Partial<Record<AttentionTabId, string>>> = {
  gaps: 'admin.attention.tabGaps',
}

/** Tab rules in display order for a member with `permissions`. */
export function buildAttentionTabRules(
  permissions: readonly PermissionCode[],
): readonly TabRule<AttentionTabId>[] {
  return [
    { id: 'attention', allowed: permissions.includes('user.manage') },
    { id: 'gaps', allowed: permissions.includes('gap.annotate') },
  ]
}
