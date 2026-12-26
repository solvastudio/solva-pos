import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import { formatMoney, toMoney, businessDate, type OutletTimezone } from '~/lib/kernel'
import type { TaxRateRow } from '~/lib/sales-calc'
import { Button, Dialog } from '~/components/ui'
import type { OutletTaxSettingsView, TaxRateHistoryView } from '~/modules/identity/shared'
import { exampleCustomerTotal, type TaxSettingsLike } from './tax-change-example'

export interface TaxChangeConfirmDialogProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly tax: OutletTaxSettingsView
  readonly taxRates: readonly TaxRateHistoryView[]
  readonly draft: TaxSettingsLike
  readonly isPending: boolean
  readonly onConfirm: () => void
}

/** Shows what a customer pays before and after the change, so a tax edit is never saved blind. */
export function TaxChangeConfirmDialog({
  open,
  onOpenChange,
  tax,
  taxRates,
  draft,
  isPending,
  onConfirm,
}: TaxChangeConfirmDialogProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const { taxProfile, priceTaxMode, cashRoundingUnit, serviceChargeEnabled, serviceChargeRate, serviceChargeTaxable } =
    draft

  const example = useMemo(() => {
    const rows: TaxRateRow[] = taxRates.map((r) => ({
      id: r.id,
      taxCode: r.taxCode,
      outletId: r.outletId,
      rate: r.rate,
      effectiveFrom: r.effectiveFrom,
    }))
    const today = businessDate(
      new Date().toISOString(),
      tax.timezone as OutletTimezone,
      tax.dayCutoffTime.slice(0, 5),
    )
    const before: TaxSettingsLike = {
      taxProfile: tax.taxProfile,
      priceTaxMode: tax.priceTaxMode,
      cashRoundingUnit: tax.cashRoundingUnit,
      serviceChargeEnabled: tax.serviceChargeEnabled,
      serviceChargeRate: tax.serviceChargeRate,
      serviceChargeTaxable: tax.serviceChargeTaxable,
    }
    const after: TaxSettingsLike = {
      taxProfile,
      priceTaxMode,
      cashRoundingUnit,
      serviceChargeEnabled,
      serviceChargeRate: serviceChargeRate.trim(),
      serviceChargeTaxable,
    }
    try {
      const b = exampleCustomerTotal(before, rows, tax.outletId, today)
      const a = exampleCustomerTotal(after, rows, tax.outletId, today)
      return b === null || a === null ? null : { before: b, after: a }
    } catch {
      return null
    }
  }, [
    tax,
    taxRates,
    taxProfile,
    priceTaxMode,
    cashRoundingUnit,
    serviceChargeEnabled,
    serviceChargeRate,
    serviceChargeTaxable,
  ])

  const formatIdr = (n: number): string => formatMoney(toMoney(n), locale)

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('admin.settings.tax.confirmTitle')}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            loading={isPending}
            onClick={() => {
              onOpenChange(false)
              onConfirm()
            }}
          >
            {t('admin.settings.tax.confirmSubmit')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-body-sm text-ink">
        <p>{t('admin.settings.tax.confirmIntro')}</p>
        <p className="font-medium">{t('admin.settings.tax.confirmExampleHeading')}</p>
        {example ? (
          <ul className="flex flex-col gap-1">
            <li className="flex justify-between gap-2">
              <span>{t('admin.settings.tax.confirmBefore')}</span>
              <span className="font-mono tabular-nums">
                {t('admin.settings.tax.confirmTotalLine', { amount: formatIdr(example.before) })}
              </span>
            </li>
            <li className="flex justify-between gap-2">
              <span>{t('admin.settings.tax.confirmAfter')}</span>
              <span className="font-mono font-medium tabular-nums">
                {t('admin.settings.tax.confirmTotalLine', { amount: formatIdr(example.after) })}
              </span>
            </li>
          </ul>
        ) : (
          <p className="text-ink-soft">{t('admin.settings.tax.confirmNoExample')}</p>
        )}
        <p className="text-caption text-ink-soft">
          {t('admin.settings.tax.confirmNoPriceConversion')}
        </p>
        {taxProfile === 'PPN_PB1' ? (
          <p className="text-caption text-ink-muted">{t('admin.settings.tax.confirmDualNote')}</p>
        ) : null}
      </div>
    </Dialog>
  )
}
