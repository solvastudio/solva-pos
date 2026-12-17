import { Numpad } from '~/components/pos/Numpad'
import { PinDots } from '~/components/pos/PinDots'
import { CircleAlert } from '~/components/ui/icons'

export interface PinEntryProps {
  readonly pinLength: number
  readonly error: string | null
  readonly disabled: boolean
  readonly onDigit: (digit: string) => void
  readonly onBackspace: () => void
  readonly onSubmit: () => void
}

/** Error banner, PIN dots and keypad, shared by the sign-in and the lock screen. */
export function PinEntry({ pinLength, error, disabled, onDigit, onBackspace, onSubmit }: PinEntryProps) {
  return (
    <>
      {error ? (
        <div
          role="alert"
          className="flex w-full items-start gap-2 rounded-control border border-danger-solid bg-danger-soft p-3 text-left text-body-sm text-danger-ink"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      <PinDots length={pinLength} maxLength={6} invalid={Boolean(error)} />

      <div className="w-full max-w-xs">
        <Numpad
          onDigit={onDigit}
          onBackspace={onBackspace}
          onSubmit={onSubmit}
          disabled={disabled}
          submitDisabled={pinLength < 4}
        />
      </div>
    </>
  )
}
