import type { ComponentType, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Banknote, Boxes, LayoutDashboard, Menu, Package } from '~/components/ui/icons'
import { isAdminNavActive } from '~/lib/admin-nav/access'
import type { AdminBottomTab, AdminBottomTabId } from '~/lib/admin-nav/bottom-tabs'
import { cn } from '~/lib/cn'
import { tenantHref } from '~/lib/tenancy/tenant-href'
import { TenantPathLink } from './TenantLink'

type TabIcon = ComponentType<{ className?: string }>

const TAB_VIEW: Readonly<
  Record<
    AdminBottomTabId,
    { icon: TabIcon; labelKey: `admin.bottomNav.${AdminBottomTabId}` }
  >
> = {
  dashboard: { icon: LayoutDashboard, labelKey: 'admin.bottomNav.dashboard' },
  reports: { icon: Banknote, labelKey: 'admin.bottomNav.reports' },
  catalog: { icon: Package, labelKey: 'admin.bottomNav.catalog' },
  stock: { icon: Boxes, labelKey: 'admin.bottomNav.stock' },
}

const TAB_CLASS =
  'flex min-h-bottomnav flex-1 flex-col items-center justify-center gap-1 text-caption font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'

function Pill({ active, children }: { active: boolean; children: ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex h-8 w-14 items-center justify-center rounded-full',
        active && 'bg-action-soft',
      )}
    >
      {children}
    </span>
  )
}

export interface AdminBottomNavProps {
  tabs: readonly AdminBottomTab[]
  pathname: string
  slug: string
  /** Opens the navigation drawer. */
  onMore: () => void
  moreExpanded: boolean
}

export function AdminBottomNav({ tabs, pathname, slug, onMore, moreExpanded }: AdminBottomNavProps) {
  const { t } = useTranslation()

  return (
    <nav
      aria-label={t('admin.shell.bottomNavLabel')}
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      className="fixed inset-x-0 bottom-0 z-nav flex border-t border-line bg-surface md:hidden"
    >
      {tabs.map((tab) => {
        const view = TAB_VIEW[tab.id]
        const Icon = view.icon
        const active = isAdminNavActive(pathname, tenantHref(slug, tab.activePrefix), tab.exact)
        return (
          <TenantPathLink
            key={tab.id}
            path={tab.path}
            aria-current={active ? 'page' : undefined}
            className={cn(TAB_CLASS, active ? 'text-ink-brand' : 'text-ink-soft')}
          >
            <Pill active={active}>
              <Icon className="size-6" aria-hidden="true" />
            </Pill>
            <span>{t(view.labelKey)}</span>
          </TenantPathLink>
        )
      })}
      <button
        type="button"
        onClick={onMore}
        aria-expanded={moreExpanded}
        aria-controls="admin-nav-drawer"
        className={cn(TAB_CLASS, 'text-ink-soft')}
      >
        <Pill active={false}>
          <Menu className="size-6" aria-hidden="true" />
        </Pill>
        <span>{t('admin.bottomNav.more')}</span>
      </button>
    </nav>
  )
}
