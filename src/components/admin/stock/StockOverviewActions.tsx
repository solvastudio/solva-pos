import { useTranslation } from 'react-i18next'
import { TenantLink } from '~/components/layout/TenantLink'
import { buttonVariants } from '~/components/ui/Button'
import { canAccess } from '~/lib/admin-nav/access'
import type { PermissionCode } from '~/modules/identity/shared'

export interface StockOverviewActionsProps {
  permissions: readonly PermissionCode[]
  /** The `back` value that points to the stock balance page. */
  back: string | undefined
}

/** Header actions of the stock balance page; each one shows only to a member who may open its page. */
export function StockOverviewActions({ permissions, back }: StockOverviewActionsProps) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-wrap items-center gap-2">
      {canAccess('stockOpening', permissions) ? (
        <TenantLink to="/$tenant/admin/stock/opening" className={buttonVariants({ variant: 'secondary', size: 'md' })}>
          {t('admin.stock.opening.title')}
        </TenantLink>
      ) : null}
      {canAccess('stockAdjustments', permissions) ? (
        // Damaged goods are a stock adjustment; its form opens with the reason "damaged" already chosen.
        <TenantLink
          to="/$tenant/admin/stock/documents/stock-adjustments/new"
          search={{ back }}
          className={buttonVariants({ variant: 'primary', size: 'md' })}
        >
          {t('admin.stock.recordWaste')}
        </TenantLink>
      ) : null}
    </div>
  )
}
