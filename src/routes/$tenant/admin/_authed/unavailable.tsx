import { createFileRoute } from '@tanstack/react-router'
import { FeatureUnavailableView } from '~/components/layout/FeatureUnavailableView'

// No guard on purpose: this is where every business-type refusal lands, so guarding it would loop.
export const Route = createFileRoute('/$tenant/admin/_authed/unavailable')({
  component: UnavailablePage,
})

function UnavailablePage() {
  return <FeatureUnavailableView />
}
