import { createFileRoute } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { LabelPrintPanel } from '~/components/admin/catalog/LabelPrintPanel'
import { TenantLink } from '~/components/layout/TenantLink'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { adminGuard } from '~/lib/admin-nav/guard'

export const Route = createFileRoute('/$tenant/admin/_authed/catalog/labels')({
  beforeLoad: adminGuard('catalogLabels'),
  component: CatalogLabelsPage,
})

function CatalogLabelsPage() {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-h1 font-semibold text-ink">{t('admin.labels.title')}</h1>
        <TenantLink
          to="/$tenant/admin/catalog"
          className="text-body font-medium text-action hover:underline"
        >
          {t('admin.import.backToCatalog')}
        </TenantLink>
      </div>
      <LabelPrintPanel tenantSlug={slug} />
    </div>
  )
}
