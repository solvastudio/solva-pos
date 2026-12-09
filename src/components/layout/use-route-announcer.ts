import { useRouterState } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'

/**
 * Announces the new page (its first `h1`, falling back to the document title) and moves focus to the
 * main landmark after a route change. Search-only changes (tabs, filters, pages) keep the pathname,
 * so they neither announce nor move focus. The first render is skipped.
 */
export function useRouteAnnouncer(mainId: string): string {
  const pathname = useRouterState({ select: (s) => s.resolvedLocation?.pathname ?? null })
  const previous = useRef<string | null>(null)
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (pathname === null) return
    if (previous.current === null) {
      previous.current = pathname
      return
    }
    if (previous.current === pathname) return
    previous.current = pathname

    // Wait one frame so the new page's heading and the document title are in the DOM.
    const frame = window.requestAnimationFrame(() => {
      const main = document.getElementById(mainId)
      const heading = main?.querySelector('h1')?.textContent?.trim()
      setMessage(heading || document.title)
      main?.focus({ preventScroll: true })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [pathname, mainId])

  return message
}
