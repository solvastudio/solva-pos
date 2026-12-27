import type { ReactNode, Ref } from 'react'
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
import { useKeyboardOpen } from '~/hooks/use-keyboard-open'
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
  /** Slot for screen-level banners, full width under the top bar (DESIGN §4.0). */
  noticeRef?: Ref<HTMLDivElement>
  /** Slot for one screen-specific top bar button. */
  headerActionRef?: Ref<HTMLSpanElement>
  mainRef?: Ref<HTMLElement>
  hideHeaderOnPhone?: boolean
  /** Task screens: no bottom navigation on phones. */
  hideBottomNav?: boolean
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
  noticeRef,
  headerActionRef,
  mainRef,
  hideHeaderOnPhone = false,
  hideBottomNav = false,
  children,
}: PosWorkspaceShellProps) {
  const { t } = useTranslation()
  const { indicator } = useSyncState()
  const keyboardOpen = useKeyboardOpen()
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
    <div className="flex h-dvh flex-col overflow-hidden bg-app">
      <ShiftClosedNotice tenantSlug={cleanSlug} />
      <header
        className={cn(
          'relative z-header flex min-h-topbar shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-3 py-1 sm:h-topbar sm:flex-nowrap sm:px-4 sm:py-0 compact:h-topbar compact:flex-nowrap compact:py-0',
          hideHeaderOnPhone && 'phone:hidden',
        )}
      >
        <div className="flex min-w-0 flex-1 basis-full items-center gap-2.5 sm:basis-0 compact:basis-0">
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

          <span ref={headerActionRef} className="contents" />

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
      <div ref={noticeRef} className="shrink-0 empty:hidden" />

      <div className="flex min-h-0 flex-1">
        <nav
          aria-label={t('pos.shellNav.navLabel')}
          className="hidden w-rail shrink-0 flex-col items-center gap-2 overflow-y-auto border-r border-line bg-surface py-3 wide:flex"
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

        <main
          ref={mainRef}
          data-scroll-restoration-id="pos-main"
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain"
        >
          {children}
        </main>
      </div>

      {keyboardOpen || hideBottomNav ? null : (
        <nav
          aria-label={t('pos.shellNav.navLabel')}
          className="flex h-16 shrink-0 items-center justify-around border-t border-line bg-surface px-2 wide:hidden"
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
      )}
    </div>
  )
}
