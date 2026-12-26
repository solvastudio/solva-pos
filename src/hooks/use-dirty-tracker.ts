import { useState } from 'react'

/**
 * Tells whether a form holds changes that were not saved. `state` must be JSON-serializable.
 * - Until the member touches the form, changes of `state` come from defaults and effects (a suggested VAT,
 *   a default date), so they move the baseline instead of counting as edits.
 * - `markSaved()` makes the state of the next render the new baseline; call it when a save succeeded.
 * - Spread `touchProps` on the element that wraps the form fields: any input, change, click or key press
 *   inside (also inside portals, such as select lists) marks the form as touched.
 */
export function useDirtyTracker(state: unknown) {
  const json = JSON.stringify(state)
  const [baseline, setBaseline] = useState(json)
  const [touched, setTouched] = useState(false)
  const [saveMarked, setSaveMarked] = useState(false)

  // Adjusting state while rendering is the documented way to derive state from a changing value.
  if (saveMarked) {
    setSaveMarked(false)
    setBaseline(json)
    setTouched(false)
  } else if (!touched && baseline !== json) {
    setBaseline(json)
  }

  const touch = () => {
    if (!touched) setTouched(true)
  }

  return {
    dirty: touched && baseline !== json,
    markSaved: () => setSaveMarked(true),
    touchProps: {
      // Input and change must use the bubble phase: a browser lets React render between the capture and
      // bubble listeners, which would put the old value back before the field's own handler reads it.
      onChange: touch,
      onInput: touch,
      onClickCapture: touch,
      onKeyDownCapture: touch,
    },
  }
}
