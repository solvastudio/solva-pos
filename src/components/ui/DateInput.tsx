import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '~/lib/cn'
import { formatBusinessDate, parseDateInput, type LocaleId } from '~/lib/kernel'
import { IconButton } from './IconButton'
import { CalendarDays } from './icons'

export interface DateInputProps {
  id?: string
  /** `YYYY-MM-DD` or empty string. */
  value: string
  onChange: (value: string) => void
  min?: string
  max?: string
  disabled?: boolean
  ariaLabel?: string
  ariaDescribedBy?: string
  className?: string
}

/** Text date field in the UI language format with a native picker button (DESIGN CMP-39). */
export function DateInput({ id, value, onChange, min, max, disabled = false, ariaLabel, ariaDescribedBy, className }: DateInputProps) {
  const { t, i18n } = useTranslation()
  const locale: LocaleId = i18n.language === 'en-US' ? 'en-US' : 'id-ID'
  const shown = value ? formatBusinessDate(value, locale) : ''
  const [prevShown, setPrevShown] = useState(shown)
  const [draft, setDraft] = useState(shown)
  const [invalid, setInvalid] = useState(false)
  const pickerRef = useRef<HTMLInputElement>(null)
  const errorId = useId()

  if (shown !== prevShown) {
    setPrevShown(shown)
    setDraft(shown)
    setInvalid(false)
  }

  /** Commits the typed text; returns false when it is not an accepted date. */
  const commit = (text: string): boolean => {
    if (text.trim() === '') {
      setInvalid(false)
      setDraft('')
      onChange('')
      return true
    }
    const parsed = parseDateInput(text, locale)
    if (!parsed || (min && parsed < min) || (max && parsed > max)) {
      setInvalid(true)
      // Never keep using the previous date while the field shows rejected text; keep the text for fixing.
      if (value !== '') {
        setPrevShown('')
        onChange('')
      }
      return false
    }
    setInvalid(false)
    setDraft(formatBusinessDate(parsed, locale))
    onChange(parsed)
    return true
  }

  const describedBy = [ariaDescribedBy, invalid ? errorId : null].filter(Boolean).join(' ') || undefined

  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      <div
        className={cn(
          'flex min-h-control-md min-w-0 items-center gap-1 rounded-control border bg-surface pl-3 pr-1 focus-within:ring-2 focus-within:ring-focus-ring',
          invalid ? 'border-2 border-danger-solid' : 'border-line-input',
          disabled ? 'bg-surface-sunken text-ink-disabled' : '',
        )}
      >
        <input
          id={id}
          type="text"
          inputMode="numeric"
          className="min-w-0 flex-1 bg-transparent text-body text-ink tabular-nums placeholder:text-ink-muted focus:outline-none"
          placeholder={t('common.date.placeholder')}
          value={draft}
          disabled={disabled}
          aria-label={ariaLabel}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => {
            // Enter submits the surrounding form before blur; commit first and block the submit on an invalid date.
            if (e.key === 'Enter' && !commit(e.currentTarget.value)) e.preventDefault()
          }}
        />
        <IconButton
          label={t('common.date.pick')}
          icon={<CalendarDays className="size-4" aria-hidden="true" />}
          variant="ghost"
          size="md"
          // Keeps the 44 px touch target; the negative margin absorbs the box border so the field matches other inputs.
          className="-my-px"
          disabled={disabled}
          onClick={() => pickerRef.current?.showPicker?.()}
        />
        <input
          ref={pickerRef}
          type="date"
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only"
          value={value}
          min={min}
          max={max}
          onChange={(e) => {
            setInvalid(false)
            onChange(e.target.value)
          }}
        />
      </div>
      {invalid ? (
        <span id={errorId} className="text-caption text-danger-ink">
          {t('common.date.invalid')}
        </span>
      ) : null}
    </div>
  )
}
