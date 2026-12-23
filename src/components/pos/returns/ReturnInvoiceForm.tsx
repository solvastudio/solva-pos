import { useTranslation } from 'react-i18next'
import { ReturnLineCard } from '~/components/pos/returns/ReturnLineCard'
import { ReturnPreviewCard } from '~/components/pos/returns/ReturnPreviewCard'
import { Card } from '~/components/ui/Card'
import { Chip } from '~/components/ui/Chip'
import { Input } from '~/components/ui/Input'
import { Segmented } from '~/components/ui/Segmented'
import { Select } from '~/components/ui/Select'
import type { LocaleId } from '~/lib/kernel'
import type { ReturnEligibilityResult } from '~/pos/domain/return-eligibility'
import type { NormalizedSource } from '~/pos/domain/return-source'
import type { ReturnDraft } from './use-return-draft'
import type { useReturnSource } from './use-return-source'

const RETURN_REASONS = [
  'DAMAGED',
  'EXPIRED',
  'WRONG_ITEM',
  'CUSTOMER_REQUEST',
  'OTHER',
] as const

export interface ReturnInvoiceFormProps {
  source: NormalizedSource
  draft: ReturnDraft
  eligibility: ReturnEligibilityResult | null
  serverCheck: ReturnType<typeof useReturnSource>['serverCheck']
  errorMsg: string | null
  /** Error text of a line, once the form has been submitted. */
  lineError: (saleLineId: string) => string | undefined
  errors: string[]
  locale: LocaleId
  onSubmit: () => void
}

export function ReturnInvoiceForm({
  source,
  draft,
  eligibility,
  serverCheck,
  errorMsg,
  lineError,
  errors,
  locale,
  onSubmit,
}: ReturnInvoiceFormProps) {
  const { t } = useTranslation()
  const { availableTenders } = draft
  return (
    <>
      <Card className="flex flex-wrap items-center justify-between gap-2 p-4">
        <div>
          <span className="text-caption text-ink-soft">{t('pos.return.invoiceHeading')}</span>
          <p className="font-mono text-h3 font-semibold text-ink">{source.invoiceNo}</p>
        </div>
        <Chip
          status={source.status === 'VOID' ? 'void' : 'synced'}
          label={
            source.status === 'VOID' ? t('pos.history.filterVoid') : t('pos.history.filterPaid')
          }
        />
      </Card>

      {eligibility && !eligibility.ok ? (
        <Card className="border-danger-line bg-danger-soft p-4 text-body font-medium text-danger-ink">
          {eligibility.reason === 'INVOICE_VOIDED'
            ? t('pos.return.voidedBanner')
            : t('pos.return.outsideWindowBanner')}
        </Card>
      ) : null}

      {serverCheck === 'SKIPPED' ? (
        <Card className="border-warning-line bg-warning-soft p-4 text-body text-warning-ink">
          {t('pos.return.serverCheckSkipped')}
        </Card>
      ) : null}

      {errorMsg ? <p className="text-body text-danger-ink">{errorMsg}</p> : null}

      <div className="flex flex-col gap-3">
        {source.lines.map((line) => (
          <ReturnLineCard
            key={line.saleLineId}
            line={line}
            inputId={`return-qty-${line.saleLineId}`}
            error={lineError(line.saleLineId)}
            qtyDraft={draft.qtyDrafts[line.saleLineId] ?? '0'}
            disposition={draft.dispositions[line.saleLineId] ?? line.defaultDisposition}
            eligibilityOk={Boolean(eligibility?.ok)}
            onStep={(delta) => draft.stepLineQty(line, delta)}
            onQtyChange={(value) => draft.setLineQty(line.saleLineId, value)}
            onDispositionChange={(value) => draft.setLineDisposition(line.saleLineId, value)}
          />
        ))}
      </div>

      <Card className="flex flex-col gap-3 p-4">
        <div className="flex flex-col gap-1">
          <label className="text-label font-medium text-ink" htmlFor="return-reason-select">
            {t('pos.return.reasonLabel')}
          </label>
          <Select
            id="return-reason-select"
            value={draft.reasonCode}
            onValueChange={draft.setReasonCode}
            options={RETURN_REASONS.map((code) => ({
              value: code,
              label: t(`pos.return.reasons.${code}`),
            }))}
          />
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-label font-medium text-ink" htmlFor="return-note-input">
            {t('pos.return.noteLabel')}
          </label>
          <Input
            id="return-note-input"
            value={draft.note}
            onChange={(e) => draft.setNote(e.target.value)}
            placeholder={t('pos.return.notePlaceholder')}
          />
        </div>

        {availableTenders.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-label font-medium text-ink">
              {t('pos.return.refundMethodLabel')}
            </span>
            <Segmented
              ariaLabel={t('pos.return.refundMethodLabel')}
              size="sm"
              value={draft.refundChoice}
              onChange={(v) => draft.setRefundChoice(v as 'CASH' | 'ORIGINAL')}
              options={[
                { value: 'CASH', label: t('pos.return.refundCash') },
                {
                  value: 'ORIGINAL',
                  label: t('pos.return.refundOriginal', {
                    name: availableTenders.map((x) => x.name).join(' + '),
                  }),
                },
              ]}
            />
          </div>
        ) : null}
      </Card>

      <ReturnPreviewCard
        preview={draft.plan?.calc ?? null}
        previewTotal={draft.plan?.total ?? null}
        refundRows={draft.plan?.rows ?? []}
        locale={locale}
        errors={errors}
        onSubmit={onSubmit}
      />
    </>
  )
}
