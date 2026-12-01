import { useTranslation } from 'react-i18next'
import { IconButton } from '~/components/ui/IconButton'
import { PanelLeftClose, PanelLeftOpen } from '~/components/ui/icons'
import { cn } from '~/lib/cn'
import type { AdminNavGroupView } from './admin-nav'
import { AdminNavList } from './AdminNavList'
import { ProfileMenu } from './ProfileMenu'
import { TenantBadge } from './TenantBadge'

export interface AdminSidebarProps {
  groups: readonly AdminNavGroupView[]
  pathname: string
  slug: string
  tenantName: string
  displayName: string
  roles: readonly string[]
  collapsed: boolean
  onToggleCollapsed: () => void
}

/**
 * Full sidebar (`lg` and up) and rail (`md` and up). `collapsed` is known on the server (cookie), so
 * only the containers that can ever be visible are rendered.
 */
export function AdminSidebar({
  groups,
  pathname,
  slug,
  tenantName,
  displayName,
  roles,
  collapsed,
  onToggleCollapsed,
}: AdminSidebarProps) {
  const { t } = useTranslation()

  return (
    <>
      {collapsed ? null : (
        <div className="fixed top-16 bottom-0 left-0 z-nav hidden w-sidebar flex-col border-r border-line bg-surface lg:flex">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line py-2 pr-2 pl-4">
            <TenantBadge variant="bar" name={tenantName} slug={slug} />
            <IconButton
              label={t('admin.shell.collapse')}
              icon={<PanelLeftClose className="size-5" />}
              variant="ghost"
              size="md"
              onClick={onToggleCollapsed}
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
            <AdminNavList
              label={t('admin.shell.navLabel')}
              groups={groups}
              pathname={pathname}
              slug={slug}
              variant="full"
            />
          </div>
          <div className="shrink-0 border-t border-line p-2">
            <ProfileMenu displayName={displayName} roles={roles} slug={slug} variant="full" />
          </div>
        </div>
      )}

      <div
        className={cn(
          'fixed top-16 bottom-0 left-0 z-nav hidden w-rail flex-col border-r border-line bg-surface md:flex',
          !collapsed && 'lg:hidden',
        )}
      >
        <div className="flex shrink-0 justify-center border-b border-line p-2">
          <TenantBadge variant="compact" name={tenantName} slug={slug} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 py-2 scrollbar-none">
          <AdminNavList
            label={t('admin.shell.navRailLabel')}
            groups={groups}
            pathname={pathname}
            slug={slug}
            variant="rail"
          />
        </div>
        <div className="flex shrink-0 flex-col gap-1 border-t border-line p-2">
          {collapsed ? (
            <div className="hidden justify-center lg:flex">
              <IconButton
                label={t('admin.shell.expand')}
                icon={<PanelLeftOpen className="size-5" />}
                variant="ghost"
                size="md"
                onClick={onToggleCollapsed}
              />
            </div>
          ) : null}
          <ProfileMenu displayName={displayName} roles={roles} slug={slug} variant="rail" />
        </div>
      </div>
    </>
  )
}
