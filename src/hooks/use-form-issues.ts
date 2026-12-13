import { useState } from 'react'

/** A failing form field and the element to focus for it. */
export interface FormIssue<F extends string> {
  readonly field: F
  readonly focusId: string
}

/**
 * Submit-time validation (DESIGN CMP-28): buttons stay enabled; the first click reveals per-field errors,
 * which then follow the form live, and focuses the first failing field. `guard()` is true when the form may submit.
 */
export function useFormIssues<F extends string>(issues: readonly FormIssue<F>[]) {
  const [shown, setShown] = useState(false)
  return {
    has: (field: F) => shown && issues.some((i) => i.field === field),
    guard: (): boolean => {
      setShown(true)
      const first = issues[0]
      if (first) document.getElementById(first.focusId)?.focus()
      return first === undefined
    },
    reset: () => setShown(false),
  }
}
