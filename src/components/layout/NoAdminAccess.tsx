import { useTranslation } from 'react-i18next'
import { buttonVariants } from '~/components/ui/Button'
import { EmptyState } from '~/components/ui/EmptyState'
import { TabletSmartphone } from '~/components/ui/icons'
import { SpaLink } from './SpaLink'

export interface NoAdminAccessProps {
  /** Full URL of the cashier terminal including the tenant slug. */
  posHref: string
}

export function NoAdminAccess({ posHref }: NoAdminAccessProps) {
  const { t } = useTranslation()

  return (
    <EmptyState
      icon={<TabletSmartphone className="size-12" aria-hidden="true" />}
      title={t('admin.dashboard.noAccessTitle')}
      description={t('admin.dashboard.noAccessBody')}
      action={
        <SpaLink href={posHref} className={buttonVariants({ variant: 'primary', size: 'lg' })}>
          {t('admin.dashboard.noAccessAction')}
        </SpaLink>
      }
    />
  )
}
