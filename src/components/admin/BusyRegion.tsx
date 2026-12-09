import type { ReactNode } from 'react'
import { cn } from '~/lib/cn'

export interface BusyRegionProps {
  /** True while the content on screen is stale and new content is loading. */
  busy: boolean
  className?: string
  children: ReactNode
}

/** Keeps content on screen while it refreshes: `aria-busy`, a thin progress line, and dimmed content. */
export function BusyRegion({ busy, className, children }: BusyRegionProps) {
  return (
    <div aria-busy={busy} className={cn('relative', className)}>
      {busy ? (
        <div aria-hidden="true" className="absolute inset-x-0 top-0 z-10 h-0.5 animate-pulse bg-action" />
      ) : null}
      <div className={cn('transition-opacity', busy && 'opacity-60')}>{children}</div>
    </div>
  )
}
