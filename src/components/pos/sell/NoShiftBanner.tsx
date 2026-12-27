import { useTranslation } from 'react-i18next'
import { TenantLink } from '~/components/layout/TenantLink'
import { buttonVariants } from '~/components/ui/Button'
import { TriangleAlert } from '~/components/ui/icons'

export function NoShiftBanner({ canOpen }: { canOpen: boolean }) {
  const { t } = useTranslation()

  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-warning-line bg-warning-soft px-4 py-3 text-warning-ink"
    >
      <div className="flex items-start gap-2.5">
        <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <div className="flex flex-col gap-0.5">
          <span className="text-label font-semibold">{t('pos.shift.bannerRequiredTitle')}</span>
          <span className="text-caption">
            {t(canOpen ? 'pos.shift.bannerRequiredBody' : 'pos.shift.openNotAllowed')}
          </span>
        </div>
      </div>

      {canOpen ? (
        <TenantLink
          to="/$tenant/pos/shift/open"
          className={buttonVariants({ variant: 'primary', size: 'md' })}
        >
          {t('pos.shift.openShiftCta')}
        </TenantLink>
      ) : null}
    </div>
  )
}
