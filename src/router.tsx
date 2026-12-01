import { QueryCache, QueryClient } from '@tanstack/react-query'
import { createRouter } from '@tanstack/react-router'
import { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query'
import { NotFoundView } from '~/components/layout/NotFoundView'
import { ensureAdminI18n, needsAdminI18n } from '~/i18n'
import { createAdminForbiddenHandler } from '~/lib/admin-nav/forbidden-error'
import { routeTree } from './routeTree.gen'

export function getRouter() {
  // `router` is declared below; the callback only runs after it exists.
  const handleForbidden = createAdminForbiddenHandler({
    getPathname: () => (typeof window === 'undefined' ? '' : window.location.pathname),
    navigate: (href) => router.navigate({ href }),
  })

  const queryClient = new QueryClient({
    // Queries only: a rejected mutation (for example an outlet outside the member's scope) is
    // reported by the page itself, so it must not throw away the form the member is filling in.
    queryCache: new QueryCache({ onError: handleForbidden }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
      },
      mutations: {
        retry: 0,
      },
    },
  })

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    trailingSlash: 'never',
    defaultNotFoundComponent: NotFoundView,
    // `beforeLoad` does not re-run for the server-rendered match on first load, so the admin dictionary
    // must be ready before hydration or the client renders raw keys (React hydration error #418).
    hydrate: async () => {
      if (needsAdminI18n(window.location.pathname)) {
        await ensureAdminI18n()
      }
    },
  })

  setupRouterSsrQueryIntegration({
    router,
    queryClient: queryClient as unknown as Parameters<
      typeof setupRouterSsrQueryIntegration
    >[0]['queryClient'],
  })

  return router
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
