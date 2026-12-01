import { useTranslation } from 'react-i18next'
import { adminCrumbText, type AdminCrumb } from '~/lib/admin-nav/breadcrumb'
import { cn } from '~/lib/cn'
import { tenantHref } from '~/lib/tenancy/tenant-href'
import { SpaLink } from './SpaLink'

const CRUMB_SEPARATOR = '›'
const BACK_CHEVRON = '‹'

export interface AdminBreadcrumbProps {
  crumbs: readonly AdminCrumb[]
  slug: string
  /** Single-line variant for the header: no bottom margin, the current page is truncated. */
  compact?: boolean
}

/**
 * Full trail from `sm` upwards; below `sm` only a back link to the nearest linked parent
 * (or the current page name when there is no parent).
 */
export function AdminBreadcrumb({ crumbs, slug, compact = false }: AdminBreadcrumbProps) {
  const { t } = useTranslation()
  const current = crumbs[crumbs.length - 1]
  if (!current) return null

  const text = (crumb: AdminCrumb) => adminCrumbText(crumb, (key) => t(key))
  const parent = [...crumbs].reverse().find((c) => !c.current && c.path)

  return (
    <nav
      aria-label={t('admin.shell.breadcrumbLabel')}
      className={cn(compact ? 'min-w-0' : 'mb-4')}
    >
      <ol
        className={cn(
          'hidden items-center gap-1.5 text-body-sm text-ink-soft sm:flex',
          compact ? 'flex-nowrap overflow-hidden' : 'flex-wrap',
        )}
      >
        {crumbs.map((crumb, index) => (
          <li
            key={`${crumb.kind}-${index}`}
            className={cn('flex items-center gap-1.5', crumb.current ? 'min-w-0' : 'shrink-0')}
          >
            {index > 0 ? (
              <span aria-hidden="true" className="text-ink-muted">
                {CRUMB_SEPARATOR}
              </span>
            ) : null}
            {crumb.path && !crumb.current ? (
              <SpaLink href={tenantHref(slug, crumb.path)} className="hover:text-ink hover:underline">
                {text(crumb)}
              </SpaLink>
            ) : (
              <span
                aria-current={crumb.current ? 'page' : undefined}
                className={cn(crumb.current && 'truncate font-medium text-ink')}
              >
                {text(crumb)}
              </span>
            )}
          </li>
        ))}
      </ol>
      <div className="truncate text-body-sm text-ink-soft sm:hidden">
        {parent?.path ? (
          <SpaLink
            href={tenantHref(slug, parent.path)}
            className="inline-flex items-center gap-1 hover:text-ink"
          >
            <span aria-hidden="true">{BACK_CHEVRON}</span>
            <span>{text(parent)}</span>
          </SpaLink>
        ) : (
          <span className="font-medium text-ink">{text(current)}</span>
        )}
      </div>
    </nav>
  )
}
