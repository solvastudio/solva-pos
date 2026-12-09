import { useEffect, useRef } from 'react'

/**
 * Reports whether a tab's local draft is dirty to its parent. Reports `false` when the component
 * unmounts, because an unmounted tab no longer holds a draft.
 */
export function useReportDirty(dirty: boolean, onDirtyChange?: (dirty: boolean) => void): void {
  const callback = useRef(onDirtyChange)
  callback.current = onDirtyChange

  useEffect(() => {
    callback.current?.(dirty)
  }, [dirty])

  useEffect(
    () => () => {
      callback.current?.(false)
    },
    [],
  )
}
