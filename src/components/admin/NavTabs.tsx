import { TenantPathLink } from '~/components/layout/TenantLink'
import type { AdminPath } from '~/lib/admin-nav/access'
import { cn } from '~/lib/cn'

export interface NavTabItem {
  readonly id: string
  readonly label: string
  /** Destination below the tenant slug, for example `/admin/stock/documents/receipts`. */
  readonly path: AdminPath
  /** Search params of the link; `undefined` values stay out of the URL. */
  readonly search?: Record<string, string | undefined> | undefined
  readonly badge?: number | string
}

export interface NavTabsProps {
  items: readonly NavTabItem[]
  /** Id of the item that matches the current page; `null` marks none. */
  activeId: string | null
  ariaLabel: string
  size?: 'sm' | 'md' | 'lg'
  className?: string
}

// Same look as the button tabs in `ui/Tabs`, so both kinds of switcher match.
const TRIGGER_SIZE: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'h-control-sm px-3 text-body',
  md: 'h-control-md px-4 text-label',
  lg: 'h-control-lg px-4 text-label',
}

/**
 * Switcher whose items are links to other routes (each item is its own page). Use it instead of `Tabs`
 * when every item has its own URL; `Tabs` stays for panels of one page (`?tab=`).
 */
export function NavTabs({ items, activeId, ariaLabel, size = 'md', className }: NavTabsProps) {
  return (
    <nav
      aria-label={ariaLabel}
      className={cn(
        'flex items-center gap-2 overflow-x-auto scrollbar-none pb-0.5 sm:flex-wrap sm:overflow-visible sm:pb-0',
        className,
      )}
    >
      {items.map((item) => {
        const active = item.id === activeId
        return (
          <TenantPathLink
            key={item.id}
            path={item.path}
            search={item.search}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'inline-flex shrink-0 items-center justify-center gap-2 rounded-control font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2',
              TRIGGER_SIZE[size],
              active ? 'bg-action text-on-action' : 'bg-surface-sunken text-ink hover:bg-line',
            )}
          >
            <span>{item.label}</span>
            {item.badge !== undefined ? (
              <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-surface px-1.5 text-label-sm tabular-nums text-ink">
                {item.badge}
              </span>
            ) : null}
          </TenantPathLink>
        )
      })}
    </nav>
  )
}
