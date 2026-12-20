import { useTranslation } from 'react-i18next'
import { useTranslate } from '~/hooks/use-translate'
import type { GrFormState, previewGrCosts } from './gr-form-state'

export interface GrSummaryBoxProps {
  isPkp: boolean
  allocMode: GrFormState['allocMode']
  preview: ReturnType<typeof previewGrCosts>
  fmt: (amount: number) => string
  /** Manual allocation still to distribute; zero when balanced. */
  manualDocRemain: number
  manualChargeRemain: number
}

/** PKP notice and totals of a goods receipt. */
export function GrSummaryBox({
  isPkp,
  allocMode,
  preview,
  fmt,
  manualDocRemain,
  manualChargeRemain,
}: GrSummaryBoxProps) {
  const { t } = useTranslation()
  const translate = useTranslate()
  const dash = t('common.dash')

  return (
    <>
      {isPkp ? (
        <p role="status" className="rounded-control bg-info-soft p-3 text-body-sm text-info-ink">
          {t('admin.stock.gr.pkpNotice')}
        </p>
      ) : null}

      <div className="rounded-control border border-line bg-surface-sunken/50 p-4 text-body-sm">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 md:grid-cols-5">
          <div>
            <dt className="text-caption text-ink-soft">{t('admin.stock.gr.sumGross')}</dt>
            <dd className="mt-0.5 font-mono font-medium tabular-nums text-ink">
              {preview.ok ? fmt(preview.result.grossTotal) : dash}
            </dd>
          </div>
          <div>
            <dt className="text-caption text-ink-soft">{t('admin.stock.gr.sumDiscount')}</dt>
            <dd className="mt-0.5 font-mono font-medium tabular-nums text-ink">
              {preview.ok ? fmt(preview.result.lineDiscountTotal + preview.result.docDiscountAmount) : dash}
            </dd>
          </div>
          <div>
            <dt className="text-caption text-ink-soft">{t('admin.stock.gr.sumCharges')}</dt>
            <dd className="mt-0.5 font-mono font-medium tabular-nums text-ink">
              {preview.ok ? fmt(preview.result.chargesTotal) : dash}
            </dd>
          </div>
          <div>
            <dt className="text-caption text-ink-soft">{t('admin.stock.gr.sumPpn')}</dt>
            <dd className="mt-0.5 font-mono font-medium tabular-nums text-ink">
              {preview.ok ? fmt(preview.result.ppnAmount) : dash}
            </dd>
          </div>
          <div>
            <dt className="text-caption font-medium text-ink-soft">{t('admin.stock.gr.sumInvoice')}</dt>
            <dd className="mt-0.5 font-mono text-title font-bold tabular-nums text-ink">
              {preview.ok ? fmt(preview.result.invoiceTotal) : dash}
            </dd>
          </div>
        </dl>

        {allocMode === 'MANUAL' && preview.ok ? (
          <div className="mt-3 flex flex-wrap gap-4 border-t border-line pt-2.5 text-caption">
            <span className={manualDocRemain !== 0 ? 'text-danger-ink' : 'text-ink-soft'}>
              {`${t('admin.stock.gr.colAllocDiscount')} — ${t('admin.stock.gr.allocRemaining', { amount: fmt(manualDocRemain) })}`}
            </span>
            <span className={manualChargeRemain !== 0 ? 'text-danger-ink' : 'text-ink-soft'}>
              {`${t('admin.stock.gr.colAllocCharge')} — ${t('admin.stock.gr.allocRemaining', { amount: fmt(manualChargeRemain) })}`}
            </span>
          </div>
        ) : null}

        {!preview.ok && preview.errorKey ? (
          <p role="alert" className="mt-2 text-body-sm text-danger-ink">
            {translate(preview.errorKey)}
          </p>
        ) : null}
      </div>
    </>
  )
}
