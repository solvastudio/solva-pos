import { redirect } from '@tanstack/react-router'
import { z } from 'zod'
import type { PermissionCode } from '~/modules/identity/shared'
import { adminForbiddenHref } from './guard'
import type { AdminAccessId } from './access'

/**
 * Zod shape for the `tab` search param of a page with tabs. Unknown or non-string values become
 * `undefined` (the same as no `?tab=`), so a stale or hand-edited URL never breaks the page.
 * Spread it into the page schema: `z.object({ ...tabSearchShape(IDS), ...other })`.
 */
export function tabSearchShape<const Ids extends readonly [string, ...string[]]>(ids: Ids) {
  const known: readonly string[] = ids
  return {
    tab: z.preprocess(
      (value) => (typeof value === 'string' && known.includes(value) ? value : undefined),
      z.enum(ids).optional(),
    ),
  }
}

/** One tab of a page, in display order. */
export interface TabRule<Id extends string> {
  id: Id
  /** `false` when the member lacks the permission for this tab. Defaults to `true`. */
  allowed?: boolean
  /** `false` when the tab does not apply to the data shown (for example Recipe on a RETAIL product). Defaults to `true`. */
  applicable?: boolean
}

export type TabResolution<Id extends string> =
  | { kind: 'show'; tab: Id }
  /** The requested tab exists but the member may not open it. */
  | { kind: 'forbidden' }
  /** The requested tab does not apply to the data; show `tab` instead. */
  | { kind: 'fallback'; tab: Id }

/** First tab, in display order, that the member may open and that applies. `null` when there is none. */
export function defaultTab<Id extends string>(rules: readonly TabRule<Id>[]): Id | null {
  const rule = rules.find((r) => r.allowed !== false && r.applicable !== false)
  return rule ? rule.id : null
}

/**
 * Decides what to show for the `?tab=` value. With no tab at all (no tab allowed and applicable) the
 * result is `forbidden`.
 */
export function resolveTab<Id extends string>(
  rules: readonly TabRule<Id>[],
  requested: Id | undefined,
): TabResolution<Id> {
  const fallback = defaultTab(rules)
  if (fallback === null) return { kind: 'forbidden' }
  if (requested === undefined) return { kind: 'show', tab: fallback }

  const rule = rules.find((r) => r.id === requested)
  if (!rule || rule.allowed === false) return { kind: 'forbidden' }
  if (rule.applicable === false) return { kind: 'fallback', tab: fallback }
  return { kind: 'show', tab: requested }
}

/** Value to write to `?tab=` for `tab`: `undefined` for the default tab so the URL stays clean. */
export function tabSearchValue<Id extends string>(
  rules: readonly TabRule<Id>[],
  tab: Id,
): Id | undefined {
  return tab === defaultTab(rules) ? undefined : tab
}

interface TabGuardArgs<Id extends string> {
  params: { tenant: string }
  search: { tab?: Id | undefined }
  context: { session?: { permissions: readonly PermissionCode[] } | null }
}

/**
 * Route `beforeLoad` helper: a `?tab=` the member may not open goes to the access denied page.
 * `rulesFor` builds the permission rules from the member's permissions; data-dependent
 * applicability is decided later in the page, where the data is known.
 */
export function tabGuard<Id extends string>(
  accessId: AdminAccessId,
  rulesFor: (permissions: readonly PermissionCode[]) => readonly TabRule<Id>[],
) {
  return ({ params, search, context }: TabGuardArgs<Id>): void => {
    const rules = rulesFor(context.session?.permissions ?? [])
    if (resolveTab(rules, search.tab).kind === 'forbidden') {
      throw redirect({ href: adminForbiddenHref(params.tenant, accessId) })
    }
  }
}
