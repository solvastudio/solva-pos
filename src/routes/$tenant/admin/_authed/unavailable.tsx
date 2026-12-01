import { createFileRoute } from '@tanstack/react-router'
import { FeatureUnavailableView } from '~/components/layout/FeatureUnavailableView'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { tenantHref } from '~/lib/tenancy/tenant-href'

// No guard on purpose: this is where every business-type refusal lands, so guarding it would loop.
export const Route = createFileRoute('/$tenant/admin/_authed/unavailable')({
  component: UnavailablePage,
})

function UnavailablePage() {
  const { slug } = useCurrentTenant()
  return <FeatureUnavailableView dashboardHref={tenantHref(slug, '/admin')} />
}
