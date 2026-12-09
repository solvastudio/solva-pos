import { useTranslation } from 'react-i18next'
import { buttonVariants } from '~/components/ui/Button'
import { EmptyState } from '~/components/ui/EmptyState'
import { TabletSmartphone } from '~/components/ui/icons'
import { TenantLink } from './TenantLink'

export function NoAdminAccess() {
  const { t } = useTranslation()

  return (
    <EmptyState
      icon={<TabletSmartphone className="size-12" aria-hidden="true" />}
      title={t('admin.dashboard.noAccessTitle')}
      description={t('admin.dashboard.noAccessBody')}
      action={
        <TenantLink to="/$tenant/pos" className={buttonVariants({ variant: 'primary', size: 'lg' })}>
          {t('admin.dashboard.noAccessAction')}
        </TenantLink>
      }
    />
  )
}
