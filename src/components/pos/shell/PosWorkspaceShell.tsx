import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Banners } from '~/components/layout/Banners'
import { LangToggle } from '~/components/layout/LangToggle'
import { SyncIndicator } from '~/components/layout/SyncIndicator'
import { TenantBadge } from '~/components/layout/TenantBadge'
import { TenantPathLink } from '~/components/layout/TenantLink'
import { Button } from '~/components/ui/Button'
import {
  Clock,
  Layers,
  LayoutGrid,
  Lock,
  LogOut,
  Menu,
  ReceiptText,
  RefreshCw,
  ShoppingCart,
} from '~/components/ui/icons'
import { cn } from '~/lib/cn'
import { ShiftClosedNotice } from '~/components/pos/shift/ShiftClosedNotice'
import { usePosFnbEnabled } from '~/pos/hooks/use-pos-fnb-enabled'
import { useSyncState } from '~/pos/hooks/use-sync-state'
import { buildPosNavSpecs, type PosNavItemSpec, type PosNavKey } from '~/pos/session/nav'
import { pagePermitted } from '~/pos/session/permissions'
import { getSessionState } from '~/pos/session/session'

export type { PosNavKey }

export interface PosWorkspaceShellProps {
  tenantName: string
  tenantSlug: string
  outletLabel?: string
  staffName?: string
  shiftOpen?: boolean
  registerType?: 'CASHIER' | 'WAITER'
  activeNav: PosNavKey
  onSyncNow?: () => void
  onLocaleChange?: (locale: 'id-ID' | 'en-US') => void | Promise<void>
  onLockScreen?: () => void
  onSwitchStaff?: () => void
  onOpenShortcuts?: () => void
  /** Screen-level banner, full width under the top bar (DESIGN §4.0). */
  notice?: ReactNode
  children: ReactNode
}

const NAV_ICONS: Record<PosNavKey, typeof ShoppingCart> = {
  sell: ShoppingCart,
  tables: LayoutGrid,
  bills: Layers,
  history: ReceiptText,
  shift: Clock,
  more: Menu,
}

export function PosWorkspaceShell({
  tenantName,
  tenantSlug,
  outletLabel,
  staffName,
  shiftOpen = false,
  registerType,
  activeNav,
  onSyncNow,
  onLocaleChange,
  onLockScreen,
  onSwitchStaff,
  onOpenShortcuts,
  notice,
  children,
}: PosWorkspaceShellProps) {
  const { t } = useTranslation()
  const { indicator } = useSyncState()
  const cleanSlug = tenantSlug.toLowerCase()
  const fnbEnabled = usePosFnbEnabled(cleanSlug)
  const staff = getSessionState().staff

  const navItems: Array<{
    key: PosNavKey
    label: string
    path: PosNavItemSpec['path']
    icon: typeof ShoppingCart
  }> = buildPosNavSpecs({ registerType, shiftOpen, fnbEnabled })
    .filter((spec) => !staff || pagePermitted(spec.path, staff))
    .map((spec) => ({
      key: spec.key,
      label: String(t(spec.labelKey as never)),
      path: spec.path,
      icon: NAV_ICONS[spec.key],
    }))

  return (
    <div className="flex min-h-screen flex-col bg-app md:h-dvh md:overflow-hidden">
      <ShiftClosedNotice tenantSlug={cleanSlug} />
      <header className="sticky top-0 z-header flex min-h-topbar shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-3 py-1 sm:h-topbar sm:flex-nowrap sm:px-4 sm:py-0">
        <div className="flex min-w-0 flex-1 basis-full items-center gap-2.5 sm:basis-0">
          <TenantBadge variant="compact" name={tenantName} slug={cleanSlug} />
          <span className="truncate text-label font-semibold text-ink">
            {outletLabel ?? t('pos.shell.registerFallback')}
          </span>
          {registerType !== 'WAITER' && shiftOpen ? (
            <span className="hidden shrink-0 rounded-full bg-success-soft px-2 py-0.5 text-caption font-medium text-success-ink sm:inline-flex">
              {t('pos.shellNav.shiftOpenBadge')}
            </span>
          ) : null}
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
          {staffName ? (
            <span className="hidden text-caption font-medium text-ink-soft lg:inline">
              {t('pos.shellNav.staffLabel', { name: staffName })}
            </span>
          ) : null}

          <SyncIndicator indicator={indicator} compact />

          {onSyncNow ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={t('pos.shell.syncNow')}
              onClick={onSyncNow}
            >
              <RefreshCw className="size-4" aria-hidden="true" />
            </Button>
          ) : null}

          {onOpenShortcuts ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="hidden sm:inline-flex"
              onClick={onOpenShortcuts}
            >
              {t('pos.shellNav.shortcuts')}
            </Button>
          ) : null}

          <span className="hidden sm:contents">
            <LangToggle onLocaleChange={onLocaleChange} />
          </span>

          {onLockScreen ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={t('pos.shellNav.lockScreen')}
              onClick={onLockScreen}
            >
              <Lock className="size-4" aria-hidden="true" />
            </Button>
          ) : null}

          {onSwitchStaff ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={t('pos.shellNav.logout')}
              onClick={onSwitchStaff}
            >
              <LogOut className="size-4" aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      </header>

      <Banners banners={indicator.banners} />
      {notice}

      <div className="flex min-h-0 flex-1">
        <nav
          aria-label={t('pos.shellNav.navLabel')}
          className="hidden w-rail shrink-0 flex-col items-center gap-2 overflow-y-auto border-r border-line bg-surface py-3 md:flex"
        >
          {navItems.map((item) => {
            const Icon = item.icon
            const active = item.key === activeNav
            return (
              <TenantPathLink
                key={item.key}
                path={item.path}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex min-h-control-md w-14 flex-col items-center justify-center gap-1 rounded-card px-1 py-2 text-caption font-medium transition-colors',
                  active
                    ? 'bg-action text-on-action'
                    : 'text-ink-soft hover:bg-surface-sunken hover:text-ink',
                )}
              >
                <Icon className="size-5" aria-hidden="true" />
                <span>{item.label}</span>
              </TenantPathLink>
            )
          })}
        </nav>

        <main className="flex min-h-0 min-w-0 flex-1 flex-col pb-16 md:overflow-y-auto md:pb-0">{children}</main>
      </div>

      <nav
        aria-label={t('pos.shellNav.navLabel')}
        className="fixed inset-x-0 bottom-0 z-header flex h-16 items-center justify-around border-t border-line bg-surface px-2 md:hidden"
      >
        {navItems.map((item) => {
          const Icon = item.icon
          const active = item.key === activeNav
          return (
            <TenantPathLink
              key={item.key}
              path={item.path}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex min-h-control-md min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-card px-1 py-1 text-caption font-medium',
                active ? 'text-action font-semibold' : 'text-ink-soft',
              )}
            >
              <Icon className="size-5" aria-hidden="true" />
              <span>{item.label}</span>
            </TenantPathLink>
          )
        })}
      </nav>
    </div>
  )
}
