import { createFileRoute } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { ImportWizard } from '~/components/admin/catalog/ImportWizard'
import { TenantLink } from '~/components/layout/TenantLink'
import { Undo2 } from '~/components/ui'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { adminGuard } from '~/lib/admin-nav/guard'
import { businessTypeAllowsFnb } from '~/modules/identity/shared'

export const Route = createFileRoute('/$tenant/admin/_authed/catalog/import')({
  beforeLoad: adminGuard('catalogImport'),
  component: CatalogImportPage,
})

function CatalogImportPage() {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const { session } = Route.useRouteContext()

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-h1 font-semibold text-ink">{t('admin.import.title')}</h1>
          <p className="text-body text-ink-soft">{t('admin.import.subtitle')}</p>
        </div>
        <TenantLink
          to="/$tenant/admin/catalog"
          className="inline-flex h-control-sm items-center gap-1.5 rounded-control px-2.5 text-label font-medium text-ink-brand hover:bg-surface-hover"
        >
          <Undo2 className="size-4 shrink-0" aria-hidden="true" />
          <span>{t('admin.import.backToCatalog')}</span>
        </TenantLink>
      </div>

      <ImportWizard
        tenantSlug={slug}
        canImportCatalog={session?.permissions.includes('catalog.import') ?? false}
        canExport={session?.permissions.includes('catalog.export') ?? false}
        allowFnb={businessTypeAllowsFnb(session?.businessType ?? 'BOTH')}
      />
    </div>
  )
}
