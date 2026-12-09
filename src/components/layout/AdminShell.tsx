import { useRouterState } from '@tanstack/react-router'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '~/components/ui/Button'
import { IconButton } from '~/components/ui/IconButton'
import { LogOut, Menu } from '~/components/ui/icons'
import { setPreferredLocaleFn, type AdminSessionView } from '~/functions/auth/session.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { buildAdminCrumbs, readEntityLabel } from '~/lib/admin-nav/breadcrumb'
import { adminBottomTabsFor } from '~/lib/admin-nav/bottom-tabs'
import { serializeNavCollapsed } from '~/lib/admin-nav/collapse-cookie'
import { APP_VERSION } from '~/lib/app-version'
import { cn } from '~/lib/cn'
import { adminNavGroupViews } from './admin-nav'
import { AdminBottomNav } from './AdminBottomNav'
import { AdminBreadcrumb } from './AdminBreadcrumb'
import { AdminNavList } from './AdminNavList'
import { AdminSidebar } from './AdminSidebar'
import { LangToggle } from './LangToggle'
import { NavDrawer } from './NavDrawer'
import { SessionStaleBanner } from './SessionStaleBanner'
import { TenantLink } from './TenantLink'
import { TenantBadge } from './TenantBadge'
import { useAdminSignOut } from './use-admin-sign-out'
import { useRouteAnnouncer } from './use-route-announcer'

export interface AdminShellProps {
  session: AdminSessionView
  /** True when the session refresh failed and the last known session is shown. */
  sessionStale?: boolean
  children: ReactNode
}

export function AdminShell({ session, sessionStale = false, children }: AdminShellProps) {
  const { t } = useTranslation()
  const { name, slug } = useCurrentTenant()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const entityLabel = useRouterState({ select: (s) => readEntityLabel(s.matches) })
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(session.navCollapsed)
  const [announcement, setAnnouncement] = useState('')
  const routeAnnouncement = useRouteAnnouncer('admin-main')
  const { signingOut, signOut } = useAdminSignOut(slug)
  const appVersion = typeof APP_VERSION === 'string' ? APP_VERSION : 'dev'

  const groups = adminNavGroupViews(session.permissions, session.businessType)
  const bottomTabs = adminBottomTabsFor(session.permissions)
  const crumbs = buildAdminCrumbs({
    pathname,
    slug,
    permissions: session.permissions,
    entityLabel,
  })

  const syncLocale = (loc: 'id-ID' | 'en-US') =>
    setPreferredLocaleFn({ data: { locale: loc } }).then(() => undefined)

  function toggleCollapsed() {
    const next = !collapsed
    setCollapsed(next)
    setAnnouncement(t(next ? 'admin.shell.collapsedAnnouncement' : 'admin.shell.expandedAnnouncement'))
    document.cookie = serializeNavCollapsed(next, slug, window.location.protocol === 'https:')
  }

  return (
    <div className="flex min-h-screen flex-col bg-app text-ink">
      <a
        href="#admin-main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-toast focus:rounded-control focus:bg-surface focus:px-4 focus:py-2 focus:text-body focus:font-medium focus:text-ink focus:shadow-popover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
      >
        {t('admin.shell.skipToContent')}
      </a>
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>
      <div aria-live="polite" aria-atomic="true" className="sr-only" data-testid="route-announcer">
        {routeAnnouncement}
      </div>
      <header className="sticky top-0 z-header flex h-16 shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-4 md:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <IconButton
            label={t('admin.shell.menuOpen')}
            icon={<Menu className="size-5" />}
            variant="ghost"
            size="md"
            className="hidden md:inline-flex lg:hidden"
            aria-expanded={drawerOpen}
            aria-controls="admin-nav-drawer"
            onClick={() => setDrawerOpen(true)}
          />
          <div className="md:hidden">
            <TenantBadge variant="compact" name={name} slug={slug} />
          </div>
          <AdminBreadcrumb crumbs={crumbs} compact />
        </div>

        <div className="hidden shrink-0 sm:block">
          <LangToggle onLocaleChange={syncLocale} />
        </div>
      </header>

      <div className="flex w-full flex-1">
        <AdminSidebar
          groups={groups}
          pathname={pathname}
          slug={slug}
          tenantName={name}
          displayName={session.displayName}
          roles={session.roleCodes}
          collapsed={collapsed}
          onToggleCollapsed={toggleCollapsed}
        />

        <NavDrawer
          id="admin-nav-drawer"
          open={drawerOpen}
          onOpenChange={setDrawerOpen}
          title={t('admin.shell.navLabel')}
        >
          <div className="mb-2 px-1">
            <TenantBadge variant="bar" name={name} slug={slug} />
          </div>
          <AdminNavList
            label={t('admin.shell.navLabel')}
            groups={groups}
            pathname={pathname}
            slug={slug}
            onNavigate={() => setDrawerOpen(false)}
          />
          <div className="mt-6 flex flex-col items-start gap-3 border-t border-line pt-4">
            <TenantLink
              to="/$tenant/admin/account"
              onClick={() => setDrawerOpen(false)}
              className="w-full truncate px-1 text-body-sm font-medium text-ink-soft hover:text-ink"
            >
              {session.displayName}
            </TenantLink>
            <LangToggle onLocaleChange={syncLocale} />
            <Button
              variant="ghost"
              size="sm"
              loading={signingOut}
              leadingIcon={<LogOut className="size-4" />}
              onClick={() => void signOut()}
            >
              {t('account.signOut')}
            </Button>
          </div>
        </NavDrawer>

        <AdminBottomNav
          tabs={bottomTabs}
          pathname={pathname}
          slug={slug}
          onMore={() => setDrawerOpen(true)}
          moreExpanded={drawerOpen}
        />

        <div
          className={cn(
            'flex min-w-0 flex-1 flex-col pb-bottomnav md:pb-0 md:pl-rail',
            !collapsed && 'lg:pl-sidebar',
          )}
        >
          {sessionStale ? <SessionStaleBanner /> : null}
          <main id="admin-main" tabIndex={-1} className="min-w-0 flex-1 p-4 focus:outline-none md:p-6">
            <div className="mx-auto w-full max-w-screen-xl">{children}</div>
          </main>
          <footer className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 border-t border-line-subtle bg-surface px-4 py-3 text-center text-caption text-ink-soft md:px-6">
            <span>
              {t('admin.shell.footerMadeBy')}{' '}
              <a
                href="https://www.solvastudio.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-ink-brand underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded-xs"
              >
                {t('admin.shell.footerStudioUrl')}
              </a>
            </span>
            <span aria-hidden="true" className="text-ink-muted">
              {'·'}
            </span>
            <span className="font-mono text-ink-muted">
              {t('admin.shell.footerVersion', { version: appVersion })}
            </span>
          </footer>
        </div>
      </div>
    </div>
  )
}
