import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { FeatureFlagsPanel } from '~/components/admin/features/FeatureFlagsPanel'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { adminGuard } from '~/lib/admin-nav/guard'
import { featureFlagsQueryOptions } from '~/queries/catalog.queries'

export const Route = createFileRoute('/$tenant/admin/_authed/features')({
  beforeLoad: adminGuard('features'),
  loader: async ({ params, context }) => {
    await context.queryClient.ensureQueryData(featureFlagsQueryOptions(params.tenant))
  },
  component: FeaturesPage,
})

function FeaturesPage() {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const { data: flags = [] } = useQuery(featureFlagsQueryOptions(slug))

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-h1 font-semibold text-ink">{t('admin.features.title')}</h1>
      <FeatureFlagsPanel tenantSlug={slug} flags={flags} />
    </div>
  )
}
