import type { ReactNode } from 'react'
import { cn } from '~/lib/cn'

export interface BusyRegionProps {
  /** True while the content on screen is stale and new content is loading. */
  busy: boolean
  /** Layout classes for the element that directly holds `children`, so `flex` and `gap` reach them. */
  className?: string
  children: ReactNode
}

/** Keeps content on screen while it refreshes: `aria-busy`, a thin progress line, and dimmed content. */
export function BusyRegion({ busy, className, children }: BusyRegionProps) {
  return (
    <div aria-busy={busy} className="relative">
      {busy ? (
        <div aria-hidden="true" className="absolute inset-x-0 top-0 z-10 h-0.5 animate-pulse bg-action" />
      ) : null}
      <div className={cn('transition-opacity', busy && 'opacity-60', className)}>{children}</div>
    </div>
  )
}
