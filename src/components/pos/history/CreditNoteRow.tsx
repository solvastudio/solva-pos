import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import { Button } from '~/components/ui/Button'
import { SyncChip } from '~/components/pos/history/SyncChip'
import { Printer } from '~/components/ui/icons'
import { formatMoney, toMoney } from '~/lib/kernel'
import type { CreditNoteRecord } from '~/pos/db/types'

export interface CreditNoteRowProps {
  creditNote: CreditNoteRecord
  timeZone?: string
  onReprint: () => void
}

/** One issued credit note: number, original invoice, time, total, sync state and reprint. */
export function CreditNoteRow({ creditNote, timeZone, onReprint }: CreditNoteRowProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-col gap-1">
        <span className="font-mono text-label font-semibold text-ink">{creditNote.cn_no}</span>
        <span className="text-caption text-ink-soft">
          {creditNote.original_invoice_no} ·{' '}
          {new Date(creditNote.occurred_at).toLocaleString(locale, {
            timeZone: creditNote.outlet_timezone || timeZone,
          })}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SyncChip status={creditNote.sync_status} />
        <span className="font-mono text-label font-semibold text-ink">
          {formatMoney(toMoney(creditNote.refund_gross + creditNote.rounding), locale)}
        </span>
        <Button
          type="button"
          variant="tonal"
          size="sm"
          leadingIcon={<Printer className="size-4" />}
          aria-label={`${t('pos.history.reprintCreditNoteButton')} ${creditNote.cn_no}`}
          onClick={onReprint}
        >
          {t('pos.history.reprintCreditNoteButton')}
        </Button>
      </div>
    </div>
  )
}
