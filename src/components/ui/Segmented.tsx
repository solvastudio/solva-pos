import { cn } from '~/lib/cn'

export interface SegmentedOption {
  readonly value: string
  readonly label: string
  readonly disabled?: boolean
}

export interface SegmentedProps {
  options: readonly SegmentedOption[]
  value: string
  onChange: (value: string) => void
  ariaLabel: string
  size?: 'sm' | 'md'
  className?: string
  /** Disables every option (no click, no keyboard change). */
  disabled?: boolean
  /** Id of a visible label element; takes precedence over `ariaLabel` for screen readers. */
  ariaLabelledBy?: string
  /** Id of a hint element describing the group. */
  ariaDescribedBy?: string
}

export function Segmented({
  options,
  value,
  onChange,
  ariaLabel,
  size = 'md',
  className,
  disabled = false,
  ariaLabelledBy,
  ariaDescribedBy,
}: SegmentedProps) {
  const heightCls = size === 'sm' ? 'h-control-sm text-body' : 'h-control-md text-label'

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-describedby={ariaDescribedBy}
      aria-disabled={disabled || undefined}
      className={cn('inline-flex rounded-control bg-surface-sunken p-1 gap-1', className)}
    >
      {options.map((opt, idx) => {
        const checked = opt.value === value
        const optDisabled = disabled || Boolean(opt.disabled)
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={checked}
            disabled={optDisabled}
            onClick={() => {
              if (optDisabled) return
              onChange(opt.value)
            }}
            onKeyDown={(e) => {
              if (optDisabled) return
              if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                e.preventDefault()
                const next = options[(idx + 1) % options.length]
                if (next && !next.disabled) onChange(next.value)
              } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                e.preventDefault()
                const prev = options[(idx - 1 + options.length) % options.length]
                if (prev && !prev.disabled) onChange(prev.value)
              }
            }}
            className={cn(
              'flex-1 rounded-md px-3 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:text-ink-disabled',
              heightCls,
              checked ? 'bg-surface font-semibold text-ink shadow-pill' : 'text-ink-soft hover:text-ink',
            )}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}
