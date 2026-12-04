import { createFileRoute, Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { UnknownBarcodesPanel } from '~/components/admin/catalog/UnknownBarcodesPanel'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { adminGuard } from '~/lib/admin-nav/guard'
import { tenantHref } from '~/lib/tenancy/tenant-href'

export const Route = createFileRoute('/$tenant/admin/_authed/catalog/unknown-barcodes')({
  beforeLoad: adminGuard('catalogUnknownBarcodes'),
  component: UnknownBarcodesPage,
})

function UnknownBarcodesPage() {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-h1 font-semibold text-ink">{t('admin.unknownBarcodes.title')}</h1>
        <Link
          to={tenantHref(slug, '/admin/catalog')}
          className="text-body font-medium text-action hover:underline"
        >
          {t('admin.import.backToCatalog')}
        </Link>
      </div>
      <UnknownBarcodesPanel tenantSlug={slug} />
    </div>
  )
}
