import { useRouterState } from '@tanstack/react-router'
import { buildBack } from '~/lib/admin-nav/back'

/**
 * The `back` value that points to the page being shown now. Pass it as `search.back` when linking to a
 * detail page, so the detail page can return here with the same filters and page.
 */
export function useCurrentBack(): string | undefined {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const searchStr = useRouterState({ select: (s) => s.location.searchStr })
  return buildBack({ pathname, searchStr })
}
