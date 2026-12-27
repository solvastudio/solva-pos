import { useEffect, useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '~/components/ui/Button'
import { Dialog } from '~/components/ui/Dialog'
import { Field } from '~/components/ui/Field'
import { MoneyInput } from '~/components/ui/MoneyInput'

export interface CorrectOpeningDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  currentAmount: number
  onNext: (amount: number) => void
}

export function CorrectOpeningDialog({
  open,
  onOpenChange,
  currentAmount,
  onNext,
}: CorrectOpeningDialogProps) {
  const { t } = useTranslation()
  const inputId = useId()
  const [amount, setAmount] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Cancel and Next close the dialog from outside its own handler, so reset on `open` itself.
  useEffect(() => {
    if (!open) {
      setAmount(null)
      setError(null)
    }
  }, [open])

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (amount === null) {
      setError(t('pos.shift.countedRequired'))
      return
    }
    if (amount === currentAmount) {
      setError(t('pos.shift.correctUnchanged'))
      return
    }
    setError(null)
    onNext(amount)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('pos.shift.correctOpening')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" size="md" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={`${inputId}-form`} variant="primary" size="md">
            {t('pos.shift.correctNext')}
          </Button>
        </>
      }
    >
      <form id={`${inputId}-form`} onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
        <Field label={t('pos.shift.newOpeningLabel')} htmlFor={inputId} error={error ?? undefined}>
          <MoneyInput
            id={inputId}
            value={amount}
            error={Boolean(error)}
            onChange={(val) => {
              setAmount(val)
              setError(null)
            }}
          />
        </Field>
      </form>
    </Dialog>
  )
}
