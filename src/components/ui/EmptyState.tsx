import type { ReactNode } from 'react'
import { cn } from '~/lib/cn'

export interface EmptyStateProps {
  icon?: ReactNode
  title: string
  description?: string
  action?: ReactNode
  secondaryAction?: ReactNode
  className?: string
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  secondaryAction,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-card p-8 text-center',
        className,
      )}
    >
      {icon ? (
        <div
          className="flex size-20 items-center justify-center rounded-full bg-surface-sunken text-ink-muted"
          aria-hidden="true"
        >
          <span className="inline-flex size-10 items-center justify-center [&>svg]:size-9">{icon}</span>
        </div>
      ) : null}
      <h3 className={cn('text-h3 font-semibold text-ink', icon ? 'mt-4' : '')}>{title}</h3>
      {description ? <p className="mt-1 max-w-md text-body text-ink-soft">{description}</p> : null}
      {action || secondaryAction ? (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          {action}
          {secondaryAction}
        </div>
      ) : null}
    </div>
  )
}
