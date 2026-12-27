import { useEffect, useRef, useState } from 'react'

/** Not in TypeScript's DOM library yet. */
interface CloseWatcherLike {
  onclose: (() => void) | null
  destroy(): void
}

/**
 * While `active`, the Android back button calls `onBack` instead of navigating.
 * Browsers without CloseWatcher keep their normal back behaviour.
 */
export function useCloseOnBack(active: boolean, onBack: () => void): void {
  const onBackRef = useRef(onBack)
  const [generation, setGeneration] = useState(0)

  useEffect(() => {
    onBackRef.current = onBack
  })

  useEffect(() => {
    if (!active) return
    const Watcher = (window as unknown as { CloseWatcher?: new () => CloseWatcherLike }).CloseWatcher
    if (!Watcher || typeof window.matchMedia !== 'function' || !window.matchMedia('(pointer: coarse)').matches) return
    const watcher = new Watcher()
    watcher.onclose = () => {
      onBackRef.current()
      // A watcher is spent after one close request: make a new one if the layer stays open.
      setGeneration((n) => n + 1)
    }
    return () => watcher.destroy()
  }, [active, generation])
}
