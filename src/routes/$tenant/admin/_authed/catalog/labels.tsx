import { createFileRoute, stripSearchParams } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { LabelPrintPanel } from '~/components/admin/catalog/LabelPrintPanel'
import { TenantLink } from '~/components/layout/TenantLink'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useTenantNavigate } from '~/hooks/use-tenant-navigate'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { labelSearchSchema } from '~/lib/filters/catalog'

const LABEL_DEFAULTS = labelSearchSchema.parse({})
const canonicalLabelSearch = canonicalSearchGuard(LABEL_DEFAULTS)

export const Route = createFileRoute('/$tenant/admin/_authed/catalog/labels')({
  validateSearch: labelSearchSchema,
  search: { middlewares: [stripSearchParams(LABEL_DEFAULTS)] },
  beforeLoad: (ctx) => {
    adminGuard('catalogLabels')(ctx)
    canonicalLabelSearch(ctx)
  },
  component: CatalogLabelsPage,
})

function CatalogLabelsPage() {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const search = Route.useSearch()
  const navigate = useTenantNavigate()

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
      <LabelPrintPanel
        tenantSlug={slug}
        filters={search}
        onFiltersChange={(patch) =>
          void navigate({
            to: '/$tenant/admin/catalog/labels',
            search: { ...search, ...patch },
            replace: true,
          })
        }
      />
    </div>
  )
}
