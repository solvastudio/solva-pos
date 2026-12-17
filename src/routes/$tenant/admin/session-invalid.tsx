import { createFileRoute } from '@tanstack/react-router'
import { SessionMismatch } from '~/components/layout/SessionMismatch'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { formatAppTitle } from '~/lib/brand'
import { safeReturnTo } from '~/lib/safe-redirect'
import { tenantHref } from '~/lib/tenancy/tenant-href'

export const Route = createFileRoute('/$tenant/admin/session-invalid')({
  validateSearch: (search: Record<string, unknown>) => ({
    returnTo: typeof search.returnTo === 'string' ? search.returnTo : undefined,
    ref: typeof search.ref === 'string' ? search.ref.slice(0, 100) : undefined,
  }),
  head: ({ match }) => {
    const ctx = match.context as { tenant?: { name?: string } | null } | undefined
    return {
      meta: [{ title: formatAppTitle('admin', ctx?.tenant?.name) }],
    }
  },
  component: SessionInvalidPage,
})

function SessionInvalidPage() {
  const { name, slug } = useCurrentTenant()
  const { returnTo, ref } = Route.useSearch()
  const target = encodeURIComponent(safeReturnTo(returnTo, slug))
  return (
    <SessionMismatch
      loginHref={`${tenantHref(slug, '/admin/login')}?returnTo=${target}`}
      tenant={{ name, slug }}
      errorRef={ref}
    />
  )
}
