import { Outlet, createFileRoute, redirect } from '@tanstack/react-router'
import { AdminShell } from '~/components/layout/AdminShell'
import {
  AdminErrorView,
  AdminNotFoundView,
  AdminShellPendingView,
} from '~/components/layout/AdminRouteStates'
import { ToastProvider } from '~/components/ui'
import {
  getInvalidSessionRefFn,
  getSessionFn,
  type AdminSessionView,
} from '~/functions/auth/session.fn'
import { changeLocale, i18next } from '~/i18n'
import { buildAdminCrumbs, buildAdminTitle, readEntityLabel } from '~/lib/admin-nav/breadcrumb'
import { parseNavCollapsed } from '~/lib/admin-nav/collapse-cookie'
import { createSearchOnlyMemory } from '~/lib/admin-nav/search-only-memory'
import { createLastSessionCache, resolveAdminSession } from '~/lib/admin-nav/session-fallback'
import { safeReturnTo } from '~/lib/safe-redirect'
import { tenantHref } from '~/lib/tenancy/tenant-href'
import type { PermissionCode } from '~/modules/identity/shared'

export interface AdminAuthedContext {
  session: AdminSessionView | null
  /** True when the session refresh failed and the last known session is shown. */
  sessionStale: boolean
}

// Browser-only memory of the last good session; `resolveAdminSession` never touches it on the server.
const lastSession = createLastSessionCache<AdminSessionView>()

// Browser-only memory so a search-only navigation does not refetch the session.
const sessionMemory = createSearchOnlyMemory<AdminAuthedContext>()

export const Route = createFileRoute('/$tenant/admin/_authed')({
  ssr: true,
  beforeLoad: async ({ params, location, context, cause }): Promise<AdminAuthedContext> => {
    if (!('tenantStatus' in context) || context.tenantStatus !== 'active') {
      return { session: null, sessionStale: false }
    }

    const reuseAllowed = typeof window !== 'undefined' && cause !== 'preload'
    const memoryKey = { slug: params.tenant, pathname: location.pathname }
    if (reuseAllowed) {
      const remembered = sessionMemory.recall(memoryKey)
      if (remembered) return remembered
    }

    const { session, stale } = await resolveAdminSession({
      slug: params.tenant,
      isBrowser: typeof window !== 'undefined',
      cache: lastSession,
      fetchSession: () => getSessionFn({ data: { slug: params.tenant } }),
      // The cookie is newer than the remembered session when the member toggled the sidebar since.
      refreshStale: (remembered) => ({
        ...remembered,
        navCollapsed: parseNavCollapsed(document.cookie),
      }),
    })
    if (!session) {
      const target = safeReturnTo(
        `${location.pathname}${location.searchStr ?? ''}`,
        params.tenant,
      )
      const returnParam = encodeURIComponent(target)
      sessionMemory.clear()
      // A leftover cookie gets an explanation first (SCR-S03); no cookie goes straight to login.
      const ref = await getInvalidSessionRefFn({ data: { slug: params.tenant } }).catch(() => null)
      const page = tenantHref(params.tenant, ref ? '/admin/session-invalid' : '/admin/login')
      throw redirect({
        href: `${page}?returnTo=${returnParam}${ref ? `&ref=${encodeURIComponent(ref)}` : ''}`,
      })
    }

    if (i18next.language !== session.locale) {
      await changeLocale(session.locale)
    }

    const result: AdminAuthedContext = { session, sessionStale: stale }
    if (reuseAllowed && !stale) sessionMemory.remember(memoryKey, result)
    return result
  },
  head: ({ match, matches }) => {
    const ctx = match.context as
      | {
          tenant?: { name?: string; slug?: string } | null
          session?: { permissions: readonly PermissionCode[] } | null
        }
      | undefined
    const crumbs = buildAdminCrumbs({
      pathname: matches[matches.length - 1]?.pathname ?? '',
      slug: ctx?.tenant?.slug ?? '',
      permissions: ctx?.session?.permissions ?? [],
      entityLabel: readEntityLabel(matches),
    })
    const leaf = matches[matches.length - 1]
    const tab = (leaf?.search as { tab?: unknown } | undefined)?.tab
    const tabKey = typeof tab === 'string' ? leaf?.staticData?.tabTitleKeys?.[tab] : undefined
    return {
      meta: [
        {
          title: buildAdminTitle({
            crumbs,
            translate: (key) => i18next.t(key),
            tenantName: ctx?.tenant?.name,
            tabLabel: tabKey ? i18next.t(tabKey as never) : null,
          }),
        },
      ],
    }
  },
  notFoundComponent: AdminNotFoundView,
  errorComponent: AdminErrorView,
  pendingComponent: AdminShellPendingView,
  component: AdminAuthedLayout,
})

function AdminAuthedLayout() {
  const { session, sessionStale } = Route.useRouteContext()
  if (!session) {
    return null
  }
  return (
    <ToastProvider bottomClassName="bottom-bottomnav pb-2 md:bottom-4 md:pb-0">
      <AdminShell session={session} sessionStale={sessionStale}>
        <Outlet />
      </AdminShell>
    </ToastProvider>
  )
}
