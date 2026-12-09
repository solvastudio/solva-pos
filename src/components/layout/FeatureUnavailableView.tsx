import { useTranslation } from 'react-i18next'
import { buttonVariants } from '~/components/ui/Button'
import { CircleAlert } from '~/components/ui/icons'
import { TenantLink } from './TenantLink'

/** Shown inside the shell when the tenant's business type does not use the requested page. */
export function FeatureUnavailableView() {
  const { t } = useTranslation()

  return (
    <section
      aria-labelledby="admin-unavailable-title"
      className="mx-auto my-6 w-full max-w-dialog-md rounded-card border border-line bg-surface p-6 shadow-card"
    >
      <div className="flex flex-col items-start gap-4">
        <div className="inline-flex size-12 items-center justify-center rounded-full bg-warning-soft text-warning-ink">
          <CircleAlert className="size-6" aria-hidden="true" />
        </div>

        <div>
          <h1 id="admin-unavailable-title" className="text-h2 font-semibold text-ink">
            {t('admin.unavailable.title')}
          </h1>
          <p className="mt-1.5 text-body text-ink-soft">{t('admin.unavailable.body')}</p>
        </div>

        <TenantLink to="/$tenant/admin" className={buttonVariants({ variant: 'primary', size: 'lg' })}>
          {t('admin.unavailable.backToDashboard')}
        </TenantLink>
      </div>
    </section>
  )
}
