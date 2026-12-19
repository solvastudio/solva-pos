import { cn } from '~/lib/cn'
import { ChevronDown } from '~/components/ui'

export interface SkuPickButtonProps {
  id?: string
  /** Accessible name, e.g. "Item" (same as the select it replaces). */
  ariaLabel: string
  /** Text of the chosen SKU, or null/empty to show the placeholder. */
  label: string | null
  placeholder: string
  disabled?: boolean
  invalid?: boolean
  onClick: () => void
}

/** Select-looking button that opens the SKU picker dialog. */
export function SkuPickButton({ id, ariaLabel, label, placeholder, disabled = false, invalid = false, onClick }: SkuPickButtonProps) {
  return (
    <button
      type="button"
      id={id}
      aria-label={ariaLabel}
      aria-invalid={invalid || undefined}
      aria-haspopup="dialog"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'inline-flex h-control-md w-full items-center justify-between gap-2 rounded-control border bg-surface px-3 text-left text-body transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:border-line disabled:bg-surface-sunken disabled:text-ink-disabled',
        invalid ? 'border-2 border-danger-solid' : 'border-line-input',
      )}
    >
      <span className={cn('min-w-0 truncate', label ? 'text-ink' : 'text-ink-muted')}>{label || placeholder}</span>
      <ChevronDown className="size-5 shrink-0 text-ink-soft" aria-hidden="true" />
    </button>
  )
}
