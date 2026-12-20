import { useTranslation } from 'react-i18next'
import { TenantPathLink } from '~/components/layout/TenantLink'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import type { AdminPath } from '~/lib/admin-nav/access'
import { parseBack } from '~/lib/admin-nav/back'

export interface BackLinkProps {
  /** The validated `?back=` value of the page (`undefined` when absent). */
  back: string | undefined
  /** Where to go when there is no usable `back`, as a path below the slug (for example `/admin/catalog`). */
  fallback: AdminPath
  /** Overrides the default "Back" text. */
  children?: string
  /** Overrides the text-link look, for example with `buttonVariants()` for a Cancel button. */
  className?: string
}

/** "Back" link of a detail page: returns to the page the member came from, or to `fallback`. */
export function BackLink({
  back,
  fallback,
  children,
  className = 'text-body font-medium text-action hover:underline',
}: BackLinkProps) {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const target = parseBack(back, slug)
  return (
    <TenantPathLink
      path={target?.path ?? fallback}
      search={target?.search}
      className={className}
    >
      {children ?? t('common.back')}
    </TenantPathLink>
  )
}
