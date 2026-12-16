import { useTranslation } from 'react-i18next'
import { RefundRows } from '~/components/pos/returns/RefundRows'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { Check } from '~/components/ui/icons'
import { formatMoney, type LocaleId, type Money } from '~/lib/kernel'

export interface ReturnDoneCardProps {
  cnNo: string
  totalRefund: Money
  refundRows: readonly { method_name: string; amount_applied: number }[]
  locale: LocaleId
  onNewReturn: () => void
  onViewHistory: () => void
}

/** Success state after a credit note is saved: number, total refund, and next actions. */
export function ReturnDoneCard({
  cnNo,
  totalRefund,
  refundRows,
  locale,
  onNewReturn,
  onViewHistory,
}: ReturnDoneCardProps) {
  const { t } = useTranslation()
  return (
    <Card className="flex flex-col items-center gap-4 p-6 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-success-soft text-success-ink">
        <Check className="size-6" />
      </div>
      <h2 className="text-h2 font-semibold text-ink">{t('pos.return.doneTitle')}</h2>
      <div className="w-full max-w-sm rounded-card border border-line bg-surface-sunken p-4 text-body">
        <div className="flex items-center justify-between">
          <span className="text-ink-soft">{t('pos.return.doneCnNo')}</span>
          <span className="font-mono font-semibold text-ink">{cnNo}</span>
        </div>
        <div className="mt-2 flex items-center justify-between">
          <span className="text-ink-soft">{t('pos.return.doneTotalRefund')}</span>
          <span className="font-mono text-h3 font-semibold text-ink">
            {formatMoney(totalRefund, locale)}
          </span>
        </div>
        <RefundRows rows={refundRows} locale={locale} rowClassName="mt-2" />
      </div>
      <div className="flex w-full max-w-sm flex-wrap gap-3">
        <Button type="button" variant="secondary" size="lg" className="flex-1" onClick={onNewReturn}>
          {t('pos.return.newReturnButton')}
        </Button>
        <Button type="button" variant="primary" size="lg" className="flex-1" onClick={onViewHistory}>
          {t('pos.return.viewHistoryButton')}
        </Button>
      </div>
    </Card>
  )
}
