import type { ReactNode } from 'react'
import { BackLink } from '~/components/admin/BackLink'
import type { AdminPath } from '~/lib/admin-nav/access'

export interface StockDocPageHeaderProps {
  title: string
  description?: string
  /** The validated `?back` value of the page. */
  back: string | undefined
  /** Where "Back" leads without a usable `back` (the list of the document type). */
  fallback: AdminPath
  /** Buttons or links of the page (Edit, Copy, ...). */
  actions?: ReactNode
}

/** Header of a stock document detail or form page: back link, title, and page actions. */
export function StockDocPageHeader({ title, description, back, fallback, actions }: StockDocPageHeaderProps) {
  return (
    <div className="flex flex-col gap-3">
      <BackLink back={back} fallback={fallback} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-h1 font-semibold text-ink">{title}</h1>
          {description ? <p className="text-body-sm text-ink-soft">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
    </div>
  )
}
