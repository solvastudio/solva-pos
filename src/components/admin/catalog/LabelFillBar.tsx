import { useMutation } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Field, FieldError, Input } from '~/components/ui'
import { listPrintableLabelRowsFn } from '~/functions/catalog/catalog-read.fn'
import {
  LABEL_MAX_PER_ROW,
  LABEL_MAX_TOTAL,
  type LabelRowView,
  type ListLabelRowsInput,
} from '~/modules/catalog/shared'
import { labelsNeededAfterFill } from './label-fill'

export interface LabelFillBarProps {
  /** What the screen shows as filters, including search text not yet submitted. */
  filter: ListLabelRowsInput
  /** Applies that filter to the table, so it matches what gets filled. */
  onApplyFilter: () => void
  qtyById: Readonly<Record<string, number>>
  onFill: (rows: LabelRowView[], perRow: number) => void
  onClear: () => void
  onPendingChange: (pending: boolean) => void
}

/** "Fill quantity" for every filter match and "clear all" (BR-CAT-063). */
export function LabelFillBar({
  filter,
  onApplyFilter,
  qtyById,
  onFill,
  onClear,
  onPendingChange,
}: LabelFillBarProps) {
  const { t } = useTranslation()
  const inputId = useId()
  const [perRowText, setPerRowText] = useState('1')
  const [submitted, setSubmitted] = useState(false)
  // Messages belong to the filter they were computed for, so they disappear when it changes.
  const [result, setResult] = useState<{ key: string; error?: string; done?: number } | null>(null)
  const key = JSON.stringify(filter)
  const shown = result?.key === key ? result : null

  const perRow = Number(perRowText)
  const perRowValid = Number.isInteger(perRow) && perRow >= 1 && perRow <= LABEL_MAX_PER_ROW
  const perRowError =
    submitted && !perRowValid
      ? t('admin.labels.fillPerRowInvalid', { max: LABEL_MAX_PER_ROW })
      : undefined

  const fill = useMutation({
    retry: 0,
    mutationFn: (data: ListLabelRowsInput) => listPrintableLabelRowsFn({ data }),
    onSettled: () => onPendingChange(false),
  })

  function handleFill() {
    setSubmitted(true)
    setResult(null)
    if (!perRowValid) {
      document.getElementById(inputId)?.focus()
      return
    }
    onApplyFilter()
    onPendingChange(true)
    fill.mutate(filter, {
      onSuccess: (res) => {
        if (res.total === 0) {
          setResult({ key, error: t('admin.labels.fillNone') })
          return
        }
        const needed = labelsNeededAfterFill(qtyById, res, perRow)
        if (needed > LABEL_MAX_TOTAL) {
          setResult({ key, error: t('admin.labels.fillTooMany', { needed, max: LABEL_MAX_TOTAL }) })
          return
        }
        onFill(res.rows, perRow)
        setResult({ key, done: res.rows.length })
      },
      onError: () => setResult({ key, error: t('admin.labels.fillFailed') }),
    })
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-3">
        <Field
          label={t('admin.labels.fillPerRowLabel')}
          htmlFor={inputId}
          error={perRowError}
          className="w-48"
        >
          <Input
            id={inputId}
            type="number"
            min={1}
            max={LABEL_MAX_PER_ROW}
            invalid={Boolean(perRowError)}
            value={perRowText}
            onChange={(e) => setPerRowText(e.target.value)}
          />
        </Field>
        <Button
          type="button"
          variant="secondary"
          loading={fill.isPending}
          disabled={!filter.outletId}
          onClick={handleFill}
        >
          {t('admin.labels.fillButton')}
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={fill.isPending}
          onClick={() => {
            setResult(null)
            onClear()
          }}
        >
          {t('admin.labels.clearButton')}
        </Button>
      </div>
      <p className="text-caption text-ink-soft">{t('admin.labels.fillHint')}</p>
      {shown?.error ? <FieldError>{shown.error}</FieldError> : null}
      {shown?.done !== undefined ? (
        <p role="status" className="text-body text-ink">
          {t('admin.labels.fillDone', { count: shown.done })}
        </p>
      ) : null}
    </div>
  )
}
