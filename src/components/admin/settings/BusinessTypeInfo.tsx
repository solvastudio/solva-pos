import { useTranslation } from 'react-i18next'
import type { BusinessType } from '~/modules/identity/shared'

export interface BusinessTypeInfoProps {
  businessType: BusinessType
}

/** Read-only line showing the tenant's business type; only the platform operator can change it. */
export function BusinessTypeInfo({ businessType }: BusinessTypeInfoProps) {
  const { t } = useTranslation()

  return (
    <section aria-labelledby="settings-business-type-title" className="flex flex-col gap-1">
      <h2 id="settings-business-type-title" className="text-title font-semibold text-ink">
        {t('admin.settings.businessType.title')}
      </h2>
      <p className="text-body font-medium text-ink">
        {t(`admin.settings.businessType.value.${businessType}`)}
      </p>
      <p className="text-body-sm text-ink-soft">{t('admin.settings.businessType.hint')}</p>
    </section>
  )
}
