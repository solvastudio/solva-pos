import { render } from '@testing-library/react'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import type { ReactElement } from 'react'

export interface TestTenant {
  id: string
  slug: string
  name: string
}

export interface RenderWithRouterOptions {
  /** Initial URL, including search. Defaults to `/acme/admin`. */
  url?: string
  /** Tenant exposed through the `/$tenant` route context. */
  tenant?: TestTenant
  /** Loader data of the page route, for components that read `breadcrumbLabel` from the matches. */
  loaderData?: Record<string, unknown>
}

const DEFAULT_TENANT: TestTenant = { id: 'tenant-1', slug: 'acme', name: 'Acme Coffee' }

/**
 * Renders `ui` inside a real in-memory router: root, then `/$tenant` (with the tenant context that
 * `useCurrentTenant` reads), then a splat route that renders `ui` for every deeper path.
 *
 * The router is loaded BEFORE rendering so the DOM is ready as soon as the returned promise resolves.
 * Assert navigation through `router.state.location` (`pathname`, `search`, `searchStr`).
 */
export async function renderWithRouter(ui: ReactElement, options: RenderWithRouterOptions = {}) {
  const url = options.url ?? '/acme/admin'
  const tenant = options.tenant ?? DEFAULT_TENANT

  // jsdom does not implement scrolling; the router calls it when restoring scroll.
  Object.defineProperty(window, 'scrollTo', { value: () => undefined, writable: true })

  const rootRoute = createRootRoute({ component: Outlet })
  const tenantRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '$tenant',
    beforeLoad: () => ({ tenantStatus: 'active' as const, tenant }),
    component: Outlet,
  })
  const pageRoute = createRoute({
    getParentRoute: () => tenantRoute,
    path: '$',
    loader: () => options.loaderData ?? {},
    component: () => ui,
  })

  const history = createMemoryHistory({ initialEntries: [url] })
  const router = createRouter({
    routeTree: rootRoute.addChildren([tenantRoute.addChildren([pageRoute])]),
    history,
  })
  await router.load()

  const view = render(<RouterProvider router={router as never} />)
  return { ...view, router, history }
}
