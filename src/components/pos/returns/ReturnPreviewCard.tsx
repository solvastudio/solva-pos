import { useTranslation } from 'react-i18next'
import { RefundRows } from '~/components/pos/returns/RefundRows'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { FieldError } from '~/components/ui/Field'
import { formatMoney, type LocaleId, type Money } from '~/lib/kernel'
import type { CreditNoteCalc } from '~/lib/sales-calc'

export interface ReturnPreviewCardProps {
  preview: CreditNoteCalc | null
  previewTotal: Money | null
  refundRows: readonly { method_name: string; amount_applied: number }[]
  locale: LocaleId
  errors: readonly string[]
  onSubmit: () => void
}

/** Live refund breakdown for the selected lines, plus the submit button. */
export function ReturnPreviewCard({
  preview,
  previewTotal,
  refundRows,
  locale,
  errors,
  onSubmit,
}: ReturnPreviewCardProps) {
  const { t } = useTranslation()
  return (
    <Card className="flex flex-col gap-2 p-4 text-body">
      <h2 className="text-h3 font-semibold text-ink">{t('pos.return.previewHeading')}</h2>
      {preview && previewTotal !== null ? (
        <>
          <div className="flex justify-between">
            <span className="text-ink-soft">{t('pos.return.previewNet')}</span>
            <span className="font-mono text-ink">{formatMoney(preview.netTotal, locale)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-ink-soft">{t('pos.return.previewTax')}</span>
            <span className="font-mono text-ink">{formatMoney(preview.taxTotal, locale)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-ink-soft">{t('pos.return.previewRounding')}</span>
            <span className="font-mono text-ink">{formatMoney(preview.rounding, locale)}</span>
          </div>
          <div className="mt-1 flex justify-between border-t border-line pt-2 font-semibold text-ink">
            <span>{t('pos.return.previewTotal')}</span>
            <span className="font-mono text-h3">{formatMoney(previewTotal, locale)}</span>
          </div>
          <RefundRows rows={refundRows} locale={locale} />
        </>
      ) : (
        <p className="text-ink-soft">{t('pos.return.noLinesSelectedHint')}</p>
      )}

      {errors.map((message) => (
        <FieldError key={message}>{message}</FieldError>
      ))}

      <Button
        id="return-submit"
        type="button"
        variant="primary"
        size="xl"
        fullWidth
        onClick={onSubmit}
      >
        {t('pos.return.submitButton')}
      </Button>
    </Card>
  )
}
