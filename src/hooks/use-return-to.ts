import { useRouter } from '@tanstack/react-router'
import { useCallback } from 'react'
import { tenantHref } from '~/lib/tenancy/tenant-href'

/** The parts of the Navigation API used here; TypeScript's DOM library does not have it yet. */
export interface NavigationLike {
  readonly currentEntry: { readonly index: number } | null
  entries(): ReadonlyArray<{ readonly url: string | null }>
}

/** Offset (negative) to the nearest earlier history entry with `pathname`, or null. */
export function historyOffsetTo(navigation: NavigationLike | undefined, pathname: string): number | null {
  const current = navigation?.currentEntry
  if (!navigation || !current) return null
  const entries = navigation.entries()
  for (let i = current.index - 1; i >= 0; i -= 1) {
    const url = entries[i]?.url
    if (url && new URL(url).pathname.replace(/\/+$/, '') === pathname) return i - current.index
  }
  return null
}

/** Pathname of the history entry just behind the current one, or null. */
export function previousPathname(navigation: NavigationLike | undefined): string | null {
  const current = navigation?.currentEntry
  if (!navigation || !current) return null
  const url = navigation.entries()[current.index - 1]?.url
  return url ? new URL(url).pathname.replace(/\/+$/, '') : null
}

function browserNavigation(): NavigationLike | undefined {
  return (window as unknown as { navigation?: NavigationLike }).navigation
}

declare module '@tanstack/history' {
  interface HistoryState {
    /** Set by the login screen: the entries behind this one belong to an earlier staff session. */
    freshSession?: boolean
  }
}

/**
 * "Go back to that screen": steps back to it when it is in history, so finished screens are not left
 * behind; otherwise replaces the current screen with it.
 */
export function useReturnTo(slug: string) {
  const router = useRouter()
  return useCallback(
    (path: `/pos/${string}`) => {
      const href = tenantHref(slug, path)
      const offset = historyOffsetTo(browserNavigation(), href)
      if (offset === null) router.history.replace(href)
      else router.history.go(offset)
    },
    [router, slug],
  )
}

/**
 * Back button of a screen that is reached from several places: steps back when the previous entry is a
 * POS screen of this staff session, otherwise returns to `fallback`.
 */
export function useGoBack(slug: string) {
  const router = useRouter()
  const returnTo = useReturnTo(slug)
  return useCallback(
    (fallback: `/pos/${string}`) => {
      const previous = previousPathname(browserNavigation())
      const posScreen =
        previous?.startsWith(tenantHref(slug, '/pos/')) === true && !/\/pos\/(login|pair)$/.test(previous)
      if (posScreen && !router.history.location.state.freshSession) router.history.back()
      else returnTo(fallback)
    },
    [returnTo, router, slug],
  )
}
