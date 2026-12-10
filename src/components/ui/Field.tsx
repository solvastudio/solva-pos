import type { ReactNode } from 'react'
import { cn } from '~/lib/cn'
import { CircleAlert } from './icons'

export interface FieldProps {
  label: string
  htmlFor: string
  hint?: ReactNode
  /** Optional node shown to the right of the label (e.g. a status chip); does not change the label/input link. */
  labelAddon?: ReactNode
  error?: string
  className?: string
  children: ReactNode
}

/** Inline validation message with the danger icon (DESIGN CMP-28); also used for errors not tied to one input. */
export function FieldError({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} className="flex items-center gap-1.5 text-body-sm text-danger-ink">
      <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </p>
  )
}

export function Field({ label, htmlFor, hint, labelAddon, error, className, children }: FieldProps) {
  const hintId = hint ? `${htmlFor}-hint` : undefined
  const errorId = error ? `${htmlFor}-error` : undefined

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      {labelAddon ? (
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={htmlFor} className="text-label font-medium text-ink">
            {label}
          </label>
          {/* Negative margins keep a taller addon (chip) from pushing the input below its sibling fields. */}
          <span className="-my-2 flex items-center">{labelAddon}</span>
        </div>
      ) : (
        <label htmlFor={htmlFor} className="text-label font-medium text-ink">
          {label}
        </label>
      )}
      {children}
      {error ? (
        <FieldError id={errorId}>{error}</FieldError>
      ) : hint ? (
        <p id={hintId} className="text-caption text-ink-muted">
          {hint}
        </p>
      ) : null}
    </div>
  )
}
