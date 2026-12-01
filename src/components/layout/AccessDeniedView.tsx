import { useTranslation } from 'react-i18next'
import { buttonVariants } from '~/components/ui/Button'
import { ErrorCodeBlock } from '~/components/ui/ErrorCodeBlock'
import { Lock } from '~/components/ui/icons'
import { SpaLink } from './SpaLink'

export interface AccessDeniedViewProps {
  /** Server reference for `ADMIN_ACCESS_DENIED#<ref>`; `null` when the log call failed. */
  refId: string | null
  /** Full dashboard URL including the tenant slug. */
  dashboardHref: string
}

export function AccessDeniedView({ refId, dashboardHref }: AccessDeniedViewProps) {
  const { t } = useTranslation()

  return (
    <section
      aria-labelledby="admin-forbidden-title"
      className="mx-auto my-6 w-full max-w-dialog-md rounded-card border border-line bg-surface p-6 shadow-card"
    >
      <div className="flex flex-col items-start gap-4">
        <div className="inline-flex size-12 items-center justify-center rounded-full bg-warning-soft text-warning-ink">
          <Lock className="size-6" aria-hidden="true" />
        </div>

        <div>
          <h1 id="admin-forbidden-title" className="text-h2 font-semibold text-ink">
            {t('admin.forbidden.title')}
          </h1>
          <p className="mt-1.5 text-body text-ink-soft">{t('error.ADMIN_ACCESS_DENIED.action')}</p>
        </div>

        {refId ? <ErrorCodeBlock code="ADMIN_ACCESS_DENIED" refId={refId} className="w-full" /> : null}

        <SpaLink href={dashboardHref} className={buttonVariants({ variant: 'primary', size: 'lg' })}>
          {t('admin.forbidden.backToDashboard')}
        </SpaLink>
      </div>
    </section>
  )
}
