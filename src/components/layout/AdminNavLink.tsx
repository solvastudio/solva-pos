import type { ComponentType } from 'react'
import type { AdminPath } from '~/lib/admin-nav/access'
import { cn } from '~/lib/cn'
import { TenantPathLink } from './TenantLink'

export type AdminNavVariant = 'full' | 'rail'

export interface AdminNavLinkProps {
  /** Destination path below the tenant slug. */
  path: AdminPath
  label: string
  /** Shorter visible label for the compact rail; `label` remains the accessible name. */
  shortLabel?: string
  icon: ComponentType<{ className?: string }>
  active: boolean
  variant?: AdminNavVariant
  onNavigate?: () => void
}

export function AdminNavLink({
  path,
  label,
  shortLabel,
  icon: Icon,
  active,
  variant = 'full',
  onNavigate,
}: AdminNavLinkProps) {
  const rail = variant === 'rail'
  const visibleLabel = rail ? (shortLabel ?? label) : label

  return (
    <TenantPathLink
      path={path}
      onClick={onNavigate}
      aria-label={rail ? label : undefined}
      title={rail && visibleLabel !== label ? label : undefined}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'rounded-control font-medium transition-colors',
        rail
          ? 'flex min-h-16 w-full flex-col items-center justify-center gap-1 px-0.5 py-2 text-center text-caption'
          : 'flex items-center gap-3 px-3 py-2.5 text-body',
        active
          ? 'bg-action-soft text-on-action-soft'
          : 'text-ink-soft hover:bg-surface-hover hover:text-ink',
      )}
    >
      <Icon className={cn('shrink-0', rail ? 'size-6' : 'size-4')} aria-hidden="true" />
      <span
        aria-hidden={rail || undefined}
        className={cn(rail && 'max-w-full truncate leading-tight')}
      >
        {visibleLabel}
      </span>
    </TenantPathLink>
  )
}
