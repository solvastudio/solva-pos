import { Outlet, createFileRoute, notFound, redirect } from '@tanstack/react-router'
import { AdminShellPendingView } from '~/components/layout/AdminRouteStates'
import { NotFoundView } from '~/components/layout/NotFoundView'
import { SuspendedView } from '~/components/layout/SuspendedView'
import { resolveTenantFn } from '~/functions/tenant/resolve.fn'
import { createSearchOnlyMemory } from '~/lib/admin-nav/search-only-memory'
import { RESERVED_SLUGS } from '~/lib/kernel'
import { canonicalizePath } from '~/lib/tenancy/canonical-path'

const RESERVED_SET = new Set<string>(RESERVED_SLUGS)
const ADMIN_PATH = /^\/[^/]+\/admin(?:\/|$)/

// Browser-only memory so a search-only navigation does not repeat the tenant lookup.
const tenantMemory = createSearchOnlyMemory<TenantRouteContext>()

export type TenantRouteContext =
  | {
      tenantStatus: 'active'
      tenant: { id: string; slug: string; name: string }
    }
  | {
      tenantStatus: 'suspended'
      tenant: null
    }

/** /pos context built from the URL alone; the POS reads tenant data from its local database. */
function localPosContext(slug: string): TenantRouteContext {
  const name = slug.toLowerCase()
  return { tenantStatus: 'active', tenant: { id: '', slug: name, name } }
}

export const Route = createFileRoute('/$tenant')({
  beforeLoad: async ({ params, location, cause }): Promise<TenantRouteContext> => {
    const canonical = canonicalizePath(location.pathname)
    if (canonical.changed) {
      throw redirect({
        href: `${canonical.pathname}${location.searchStr ?? ''}`,
        statusCode: 308,
      })
    }

    if (RESERVED_SET.has(params.tenant.toLowerCase())) {
      throw notFound()
    }

    const reuseAllowed =
      typeof window !== 'undefined' && cause !== 'preload' && ADMIN_PATH.test(location.pathname)
    const memoryKey = { slug: params.tenant, pathname: location.pathname }
    if (reuseAllowed) {
      const remembered = tenantMemory.recall(memoryKey)
      if (remembered) return remembered
    }

    const isPosPath = /^\/[^/]+\/pos(\/|$)/.test(location.pathname)
    // Never wait for the server in the browser: suspension and revocation arrive through sync.
    if (isPosPath && typeof window !== 'undefined') {
      return localPosContext(params.tenant)
    }
    try {
      const res = await resolveTenantFn({ data: { slug: params.tenant } })
      if (res.kind === 'not_found') {
        throw notFound()
      }
      if (res.kind === 'suspended') {
        return { tenantStatus: 'suspended', tenant: null }
      }

      const active: TenantRouteContext = {
        tenantStatus: 'active',
        tenant: {
          id: res.tenantId,
          slug: res.slug,
          name: res.name,
        },
      }
      if (reuseAllowed) tenantMemory.remember(memoryKey, active)
      return active
    } catch (err) {
      // Re-throw real router throws (notFound / redirect); only fall back offline for /pos shell.
      if (err && typeof err === 'object' && ('isNotFound' in err || 'status' in err)) {
        throw err
      }
      if (!isPosPath) {
        throw err
      }
      return localPosContext(params.tenant)
    }
  },
  notFoundComponent: NotFoundView,
  pendingComponent: AdminShellPendingView,
  component: TenantLayoutComponent,
})

function TenantLayoutComponent() {
  const ctx = Route.useRouteContext()
  if (ctx.tenantStatus === 'suspended') {
    return <SuspendedView />
  }
  return <Outlet />
}
