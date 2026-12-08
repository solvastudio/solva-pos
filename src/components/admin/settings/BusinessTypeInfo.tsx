import type { ComponentType } from 'react'
import { useTranslation } from 'react-i18next'
import { Card, Layers, Lock, Package, Store, Utensils } from '~/components/ui'
import { cn } from '~/lib/cn'
import type { BusinessType } from '~/modules/identity/shared'

export interface BusinessTypeInfoProps {
  businessType: BusinessType
}

const BUSINESS_TYPE_STYLE: Record<
  BusinessType,
  {
    icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>
    badgeClass: string
  }
> = {
  FNB: {
    icon: Utensils,
    badgeClass: 'bg-info-soft border-info-line text-info-ink',
  },
  RETAIL: {
    icon: Package,
    badgeClass: 'bg-surface-sunken border-line-strong text-ink',
  },
  BOTH: {
    icon: Layers,
    badgeClass: 'bg-teal-soft border-teal-line text-teal-ink',
  },
}

/** Read-only card showing the tenant's business type; only the platform operator can change it. */
export function BusinessTypeInfo({ businessType }: BusinessTypeInfoProps) {
  const { t } = useTranslation()
  const { icon: TypeIcon, badgeClass } = BUSINESS_TYPE_STYLE[businessType]

  return (
    <section aria-labelledby="settings-business-type-title">
      <Card padding="admin" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-control bg-action-soft text-on-action-soft">
              <Store className="size-5" aria-hidden="true" />
            </div>
            <h2 id="settings-business-type-title" className="text-h2 font-semibold text-ink">
              {t('admin.settings.businessType.title')}
            </h2>
          </div>

          <span
            className={cn(
              'inline-flex h-chip-md items-center gap-1.5 rounded-md border px-2.5 text-label-sm font-semibold whitespace-nowrap',
              badgeClass,
            )}
          >
            <TypeIcon className="size-4 shrink-0" aria-hidden="true" />
            <span>{t(`admin.settings.businessType.value.${businessType}`)}</span>
          </span>
        </div>

        <div className="flex items-start gap-2.5 rounded-control border border-line bg-surface-sunken px-3.5 py-2.5 text-body-sm text-ink-soft">
          <Lock className="mt-0.5 size-4 shrink-0 text-ink-muted" aria-hidden="true" />
          <p>{t('admin.settings.businessType.hint')}</p>
        </div>
      </Card>
    </section>
  )
}
