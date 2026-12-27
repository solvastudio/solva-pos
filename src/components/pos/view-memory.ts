import { useCallback, useEffect, useState } from 'react'

/**
 * Screen choices (category, scroll position, filters) kept while the till runs, so going back to a
 * screen shows it as it was left. Entries are tiny; nothing is persisted.
 */
const memory = new Map<string, unknown>()

export function recall<T>(key: string): T | undefined {
  return memory.get(key) as T | undefined
}

export function remember(key: string, value: unknown): void {
  memory.set(key, value)
}

export function forgetViews(): void {
  memory.clear()
}

/** Like `useState`, but the value survives leaving the screen. A new `key` starts from `initial`. */
export function useRememberedState<T>(key: string, initial: T): [T, (next: T) => void] {
  const [, setVersion] = useState(0)
  const value = memory.has(key) ? (memory.get(key) as T) : initial
  const set = useCallback(
    (next: T) => {
      memory.set(key, next)
      setVersion((v) => v + 1)
    },
    [key],
  )
  return [value, set]
}

/** Restores the scroll position of `scroller` once `ready`, and keeps saving it under `key`. */
export function useRememberedScroll(
  key: string | undefined,
  scroller: HTMLElement | null,
  ready: boolean,
): void {
  useEffect(() => {
    if (!key || !scroller || !ready) return
    const save = () => remember(key, scroller.scrollTop)
    // Next frame: after layout, and after the router's own scroll reset.
    const frame = requestAnimationFrame(() => {
      scroller.scrollTop = recall<number>(key) ?? 0
      scroller.addEventListener('scroll', save, { passive: true })
    })
    return () => {
      cancelAnimationFrame(frame)
      scroller.removeEventListener('scroll', save)
    }
  }, [key, scroller, ready])
}
