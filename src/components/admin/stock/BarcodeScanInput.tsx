import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '~/lib/cn'
import { Input } from '~/components/ui'

export interface BarcodeScanInputProps {
  id: string
  className?: string
  /** Called with the trimmed text when Enter is pressed; resolves to an error message or null. */
  onScan: (barcode: string) => Promise<string | null>
}

/** Scanner-friendly input: a USB scanner types the code and sends Enter (BR-CAT-034). */
export function BarcodeScanInput({ id, className, onScan }: BarcodeScanInputProps) {
  const { t } = useTranslation()
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <Input
        id={id}
        aria-label={t('admin.stock.scanLabel')}
        placeholder={t('admin.stock.scanLabel')}
        value={value}
        readOnly={busy}
        autoComplete="off"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={async (e) => {
          if (e.key !== 'Enter') return
          e.preventDefault()
          const text = value.trim()
          if (text.length === 0 || busy) return
          setBusy(true)
          try {
            setError(await onScan(text))
          } catch {
            setError(t('admin.stock.actionFailed'))
          } finally {
            setBusy(false)
            setValue('')
          }
        }}
      />
      {error ? (
        <p role="alert" className="text-caption text-danger-ink">
          {error}
        </p>
      ) : null}
    </div>
  )
}
