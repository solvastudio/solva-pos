import { useCallback, useEffect, useRef } from 'react'
import { resolveTab, tabSearchValue, type TabRule } from '~/lib/admin-nav/tabs'

export interface UseUrlTabInput<Id extends string> {
  rules: readonly TabRule<Id>[]
  /** The validated `?tab=` value (`undefined` when absent or unknown). */
  requested: Id | undefined
  /** Writes the tab to the URL with a history `push`. Receives `undefined` for the default tab. */
  onNavigate: (tab: Id | undefined) => void
  /** Called once when the requested tab does not apply to the data; the page replaces the URL. */
  onFallback?: (tab: Id) => void
}

export interface UseUrlTab<Id extends string> {
  /** Tab to render; `null` only when the member may open no tab (the route guard redirects first). */
  activeTab: Id | null
  /** For `Tabs.onValueChange`. */
  setActiveTab: (value: string) => void
}

export function useUrlTab<Id extends string>({
  rules,
  requested,
  onNavigate,
  onFallback,
}: UseUrlTabInput<Id>): UseUrlTab<Id> {
  const resolution = resolveTab(rules, requested)
  const activeTab = resolution.kind === 'forbidden' ? null : resolution.tab

  const rulesRef = useRef(rules)
  rulesRef.current = rules
  const onNavigateRef = useRef(onNavigate)
  onNavigateRef.current = onNavigate
  const onFallbackRef = useRef(onFallback)
  onFallbackRef.current = onFallback

  const fallbackTab = resolution.kind === 'fallback' ? resolution.tab : null
  useEffect(() => {
    if (fallbackTab !== null) onFallbackRef.current?.(fallbackTab)
  }, [fallbackTab, requested])

  const setActiveTab = useCallback((value: string) => {
    onNavigateRef.current(tabSearchValue(rulesRef.current, value as Id))
  }, [])

  return { activeTab, setActiveTab }
}
