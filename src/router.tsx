import { QueryCache, QueryClient } from '@tanstack/react-query'
import { createRouter } from '@tanstack/react-router'
import { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query'
import { NotFoundView } from '~/components/layout/NotFoundView'
import { AdminPendingView } from '~/components/layout/AdminRouteStates'
import { parseStringSearch, stringifyStringSearch } from '~/lib/search/string-search'
import { changeLocale, ensureAdminI18n, needsAdminI18n } from '~/i18n'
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
    parseSearch: parseStringSearch,
    stringifySearch: stringifyStringSearch,
    scrollRestoration: true,
    // The POS scrolls inside <main>, which stays mounted across screens: reset it on new navigations.
    scrollToTopSelectors: ['[data-scroll-restoration-id="pos-main"]'],
    trailingSlash: 'never',
    defaultNotFoundComponent: NotFoundView,
    // Admin pages show a skeleton after 200 ms and keep it for at least 300 ms to avoid flicker;
    // the component renders nothing outside the admin shell.
    defaultPendingComponent: AdminPendingView,
    defaultPendingMs: 200,
    defaultPendingMinMs: 300,
    // `beforeLoad` does not re-run for the server-rendered match on first load, so the admin dictionary
    // and the server's language (named by `<html lang>`) must be in place before hydration, or the
    // client renders raw keys or text in another language (React hydration error #418).
    hydrate: async () => {
      if (needsAdminI18n(window.location.pathname)) {
        await ensureAdminI18n()
      }
      await changeLocale(document.documentElement.lang === 'en' ? 'en-US' : 'id-ID')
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

  interface StaticDataRouteOption {
    /** i18n keys of the tab names by tab id; the page title shows the active tab's name. */
    tabTitleKeys?: Readonly<Record<string, string>>
  }
}
