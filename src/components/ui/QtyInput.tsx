import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import { cn } from '~/lib/cn'
import { formatQty, parseQty, parseQtyLocale, qtyToDecimal, type LocaleId, type QtyParseError } from '~/lib/kernel'

/** Value sent to `onChange` while the typed text is not a valid quantity; `parseQty` rejects it. */
export const QTY_INPUT_INVALID = 'invalid'

/** True when `text` is a canonical quantity above zero; `QTY_INPUT_INVALID` and `''` are not. */
export function isPositiveQty(text: string): boolean {
  try {
    return qtyToDecimal(parseQty(text)).gt(0)
  } catch {
    return false
  }
}

export interface QtyInputProps {
  id?: string
  /** Canonical quantity (`"1.5"`), `''` when empty, or `QTY_INPUT_INVALID`. */
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  readOnly?: boolean
  /** Extra invalid state from the caller (e.g. exceeds remaining qty). */
  invalid?: boolean
  ariaLabel?: string
  ariaDescribedBy?: string
  className?: string
  /** Hide the built-in parse error text (caller shows its own). Default false. */
  hideParseError?: boolean
}

const INPUT_CLASS =
  'min-h-control-md w-full min-w-0 rounded-control border bg-surface px-3 text-right font-mono tabular-nums text-body text-ink placeholder:text-ink-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:text-ink-disabled'

function display(value: string, locale: LocaleId): string | null {
  if (value === '') return ''
  try {
    return formatQty(parseQty(value), locale)
  } catch {
    return null
  }
}

/** Quantity field with strict locale parsing (DESIGN CMP-03 Kuantitas, BR-I18N-006). */
export function QtyInput({
  id,
  value,
  onChange,
  disabled = false,
  readOnly = false,
  invalid = false,
  ariaLabel,
  ariaDescribedBy,
  className,
  hideParseError = false,
}: QtyInputProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const errorId = useId()
  const [focused, setFocused] = useState(false)
  const [draft, setDraft] = useState(() => display(value, locale) ?? '')
  const [parseError, setParseError] = useState<QtyParseError | null>(null)
  const [prevValue, setPrevValue] = useState(value)

  if (value !== prevValue) {
    setPrevValue(value)
    if (!focused && value !== QTY_INPUT_INVALID) {
      setDraft(display(value, locale) ?? '')
      setParseError(null)
    }
  }

  const shown = focused || value === QTY_INPUT_INVALID ? draft : (display(value, locale) ?? draft)
  const errorText = parseError === 'DOT_DECIMAL' ? t('common.qty.dotDecimal') : parseError ? t('common.qty.invalid') : null
  const describedBy = [ariaDescribedBy, errorText && !hideParseError ? errorId : null].filter(Boolean).join(' ') || undefined

  return (
    <div className={cn('flex min-w-0 w-full flex-col gap-1', className)}>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={shown}
        disabled={disabled}
        readOnly={readOnly}
        aria-label={ariaLabel}
        aria-invalid={invalid || parseError !== null || undefined}
        aria-describedby={describedBy}
        onFocus={() => {
          setFocused(true)
          if (value !== QTY_INPUT_INVALID) setDraft(display(value, locale) ?? draft)
        }}
        onBlur={() => setFocused(false)}
        onChange={(e) => {
          const text = e.target.value
          setDraft(text)
          if (text.trim() === '') {
            setParseError(null)
            onChange('')
            return
          }
          const r = parseQtyLocale(text, locale)
          setParseError(r.ok ? null : r.error)
          onChange(r.ok ? r.qty : QTY_INPUT_INVALID)
        }}
        className={cn(
          INPUT_CLASS,
          readOnly ? 'bg-surface-sunken text-ink-soft' : '',
          invalid || parseError !== null ? 'border-2 border-danger-solid' : 'border-line-input',
        )}
      />
      {errorText && !hideParseError ? (
        <span id={errorId} className="text-caption text-danger-ink">
          {errorText}
        </span>
      ) : null}
    </div>
  )
}
