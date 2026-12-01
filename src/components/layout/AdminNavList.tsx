import { useEffect, useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { isAdminNavActive } from '~/lib/admin-nav/access'
import { cn } from '~/lib/cn'
import { tenantHref } from '~/lib/tenancy/tenant-href'
import type { AdminNavGroupView } from './admin-nav'
import { AdminNavLink, type AdminNavVariant } from './AdminNavLink'

export interface AdminNavListProps {
  /** Accessible name of the `<nav>` landmark (already translated); must differ between lists on one page. */
  label: string
  groups: readonly AdminNavGroupView[]
  pathname: string
  slug: string
  variant?: AdminNavVariant
  /** Called after a link is clicked (the drawer uses it to close itself). */
  onNavigate?: () => void
}

export function AdminNavList({
  label,
  groups,
  pathname,
  slug,
  variant = 'full',
  onNavigate,
}: AdminNavListProps) {
  const { t } = useTranslation()
  // Several lists can be on the page at once (sidebar, rail, drawer); ids must not collide.
  const uid = useId()
  const rail = variant === 'rail'
  const navRef = useRef<HTMLElement>(null)
  // The sidebar, rail and drawer can scroll; keep the current page visible.
  useEffect(() => {
    navRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' })
  }, [pathname])

  return (
    <nav ref={navRef} aria-label={label} className="flex flex-col gap-1">
      {groups.map((group, index) => {
        const headingId = `${uid}-${group.id}`
        return (
          <div
            key={group.id}
            role={group.labelKey ? 'group' : undefined}
            aria-labelledby={group.labelKey ? headingId : undefined}
            className={cn('flex flex-col gap-1', rail && index > 0 && 'mt-2 border-t border-line pt-2')}
          >
            {group.labelKey ? (
              <p
                id={headingId}
                className={
                  rail ? 'sr-only' : 'px-3 pt-4 pb-1 text-caption font-medium text-ink-muted'
                }
              >
                {t(group.labelKey)}
              </p>
            ) : null}
            {group.items.map((item) => (
              <AdminNavLink
                key={item.id}
                href={tenantHref(slug, item.path)}
                label={t(item.labelKey)}
                shortLabel={t(item.railLabelKey)}
                icon={item.icon}
                variant={variant}
                active={isAdminNavActive(
                  pathname,
                  tenantHref(slug, item.activePrefix),
                  item.exact,
                )}
                onNavigate={onNavigate}
              />
            ))}
          </div>
        )
      })}
    </nav>
  )
}
