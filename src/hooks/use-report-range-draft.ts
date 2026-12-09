import { useState } from 'react'
import { validateReportRangeInput } from '~/lib/filters/reports'

export interface ReportRangeValue {
  /** `undefined` for both means "use the server default range". */
  readonly from: string | undefined
  readonly to: string | undefined
}

export interface ReportRangeErrors {
  /** i18n keys (admin namespace), one per date box. */
  readonly from?: string
  readonly to?: string
}

interface Options {
  /** The range currently in the URL (or local applied state). */
  from: string | undefined
  to: string | undefined
  onApply: (range: ReportRangeValue) => void
}

/**
 * Draft state for the two date boxes of a report filter. Typing only changes the draft; `submit`
 * validates it and applies it (Enter or the Show button). The drafts follow the applied range when it
 * changes from outside (browser Back, a menu link).
 */
export function useReportRangeDraft({ from, to, onApply }: Options) {
  const [fromDraft, setFromDraftState] = useState(from ?? '')
  const [toDraft, setToDraftState] = useState(to ?? '')
  const [errors, setErrors] = useState<ReportRangeErrors>({})

  const appliedKey = `${from ?? ''}|${to ?? ''}`
  const [prevKey, setPrevKey] = useState(appliedKey)
  if (appliedKey !== prevKey) {
    setPrevKey(appliedKey)
    setFromDraftState(from ?? '')
    setToDraftState(to ?? '')
    setErrors({})
  }

  const setFromDraft = (value: string) => {
    setFromDraftState(value)
    setErrors({})
  }
  const setToDraft = (value: string) => {
    setToDraftState(value)
    setErrors({})
  }

  /** Validates and applies the drafts. Returns false (and sets per-field errors) when they are not valid. */
  const submit = (): boolean => {
    const issue = validateReportRangeInput(fromDraft, toDraft)
    if (issue) {
      setErrors({ [issue.field]: issue.messageKey })
      return false
    }
    setErrors({})
    onApply(fromDraft === '' ? { from: undefined, to: undefined } : { from: fromDraft, to: toDraft })
    return true
  }

  /** Clears both boxes and applies the server default range. */
  const reset = () => {
    setFromDraftState('')
    setToDraftState('')
    setErrors({})
    onApply({ from: undefined, to: undefined })
  }

  return { fromDraft, toDraft, setFromDraft, setToDraft, errors, submit, reset }
}
