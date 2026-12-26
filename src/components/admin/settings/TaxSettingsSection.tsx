import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useReportDirty } from '~/hooks/use-report-dirty'
import {
  Button,
  Card,
  Field,
  Input,
  Select,
  Switch,
} from '~/components/ui'
import type {
  AddTaxRateInput,
  OutletTaxSettingsView,
  TaxRateHistoryView,
  UpdateOutletTaxSettingsInput,
} from '~/modules/identity/shared'
import { isTaxDraftDirty } from './settings-dirty'
import { TaxChangeConfirmDialog } from './TaxChangeConfirmDialog'
import type { TaxSettingsLike } from './tax-change-example'
import { TaxRateHistorySection } from './TaxRateHistorySection'

export interface TaxSettingsSectionProps {
  readonly tax: OutletTaxSettingsView
  readonly taxRates: readonly TaxRateHistoryView[]
  readonly isPending?: boolean
  readonly onSaveTaxSettings: (input: UpdateOutletTaxSettingsInput) => Promise<void>
  readonly onAddTaxRate: (input: AddTaxRateInput) => Promise<void>
  readonly onDirtyChange?: (dirty: boolean) => void
}

export function TaxSettingsSection({
  tax,
  taxRates,
  isPending = false,
  onSaveTaxSettings,
  onAddTaxRate,
  onDirtyChange,
}: TaxSettingsSectionProps) {
  const { t } = useTranslation()
  const idPrefix = useId()
  const [confirmOpen, setConfirmOpen] = useState(false)

  const [taxProfile, setTaxProfile] = useState<'NONE' | 'PPN' | 'PB1' | 'PPN_PB1'>(tax.taxProfile)
  const [priceTaxMode, setPriceTaxMode] = useState<'INCLUSIVE' | 'EXCLUSIVE'>(tax.priceTaxMode)
  const [cashRoundingUnit, setCashRoundingUnit] = useState<0 | 100 | 500 | 1000>(
    tax.cashRoundingUnit,
  )
  const [serviceChargeEnabled, setServiceChargeEnabled] = useState(tax.serviceChargeEnabled)
  const [serviceChargeRate, setServiceChargeRate] = useState(tax.serviceChargeRate)
  const [serviceChargeTaxable, setServiceChargeTaxable] = useState(tax.serviceChargeTaxable)

  const [serviceChargeRateError, setServiceChargeRateError] = useState<string | null>(null)
  useEffect(() => {
    setTaxProfile(tax.taxProfile)
    setPriceTaxMode(tax.priceTaxMode)
    setCashRoundingUnit(tax.cashRoundingUnit)
    setServiceChargeEnabled(tax.serviceChargeEnabled)
    setServiceChargeRate(tax.serviceChargeRate)
    setServiceChargeTaxable(tax.serviceChargeTaxable)
  }, [tax])

  const draft: TaxSettingsLike = {
    taxProfile,
    priceTaxMode,
    cashRoundingUnit,
    serviceChargeEnabled,
    serviceChargeRate,
    serviceChargeTaxable,
  }
  const dirty = isTaxDraftDirty(tax, draft)
  useReportDirty(dirty, onDirtyChange)

  const buildSaveInput = (): UpdateOutletTaxSettingsInput => ({
    outletId: tax.outletId,
    taxProfile,
    priceTaxMode,
    cashRoundingUnit,
    serviceChargeEnabled,
    serviceChargeRate: serviceChargeRate.trim(),
    serviceChargeTaxable,
  })

  const doSave = async () => {
    await onSaveTaxSettings(buildSaveInput())
  }

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault()
    if (serviceChargeEnabled) {
      const cleanSc = serviceChargeRate.trim()
      const n = Number(cleanSc)
      if (!cleanSc || !Number.isFinite(n) || n < 0) {
        setServiceChargeRateError(t('validation.nonNegativeNumber'))
        return
      }
    }
    setServiceChargeRateError(null)
    if (dirty) {
      setConfirmOpen(true)
      return
    }
    await doSave()
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="rounded-control border border-info-line bg-info-soft p-4 text-body-sm text-info-ink">
        <p className="font-medium">{t('admin.settings.tax.nextTxBanner')}</p>
        <p className="mt-1 text-caption">{t('admin.settings.tax.rsk06Help')}</p>
      </div>

      {!tax.legalEntityIsPkp ? (
        <div
          role="alert"
          className="rounded-control border border-warning-line bg-warning-soft p-4 text-body-sm text-warning-ink"
        >
          {t('admin.settings.tax.ppnRequiresPkpWarning')}
        </div>
      ) : null}

      <Card className="p-5">
        <form onSubmit={(e) => void handleSave(e)} className="flex flex-col gap-5">
          <div className="border-b border-line pb-3">
            <h2 className="text-h2 font-semibold text-ink">
              {t('admin.settings.tax.sectionTitle')}
            </h2>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <Field
              label={t('admin.settings.tax.taxProfileLabel')}
              htmlFor={`${idPrefix}-tax-profile`}
            >
              <Select
                id={`${idPrefix}-tax-profile`}
                value={taxProfile}
                onValueChange={(v) => setTaxProfile(v as 'NONE' | 'PPN' | 'PB1' | 'PPN_PB1')}
                options={[
                  { value: 'NONE', label: t('admin.settings.tax.profileNONE') },
                  ...(tax.legalEntityIsPkp || taxProfile === 'PPN'
                    ? [{ value: 'PPN', label: t('admin.settings.tax.profilePPN') }]
                    : []),
                  { value: 'PB1', label: t('admin.settings.tax.profilePB1') },
                  ...(tax.legalEntityIsPkp || taxProfile === 'PPN_PB1'
                    ? [{ value: 'PPN_PB1', label: t('admin.settings.tax.profilePPN_PB1') }]
                    : []),
                ]}
              />
              {taxProfile === 'PPN_PB1' ? (
                <p className="mt-1 text-caption text-ink-muted">{t('admin.settings.tax.dualProfileHint')}</p>
              ) : null}
              {tax.legalEntityIsPkp && taxProfile === 'NONE' ? (
                <p className="text-caption text-warning-ink">{t('admin.settings.tax.pkpUntaxedWarning')}</p>
              ) : null}
            </Field>

            <Field
              label={t('admin.settings.tax.priceTaxModeLabel')}
              htmlFor={`${idPrefix}-price-mode`}
            >
              <Select
                id={`${idPrefix}-price-mode`}
                value={priceTaxMode}
                onValueChange={(v) => setPriceTaxMode(v as 'INCLUSIVE' | 'EXCLUSIVE')}
                options={[
                  { value: 'EXCLUSIVE', label: t('admin.settings.tax.modeEXCLUSIVE') },
                  { value: 'INCLUSIVE', label: t('admin.settings.tax.modeINCLUSIVE') },
                ]}
              />
            </Field>

            <Field
              label={t('admin.settings.tax.roundingLabel')}
              htmlFor={`${idPrefix}-rounding`}
            >
              <Select
                id={`${idPrefix}-rounding`}
                value={String(cashRoundingUnit)}
                onValueChange={(v) => setCashRoundingUnit(Number(v) as 0 | 100 | 500 | 1000)}
                options={[
                  { value: '0', label: t('admin.settings.tax.rounding0') },
                  { value: '100', label: t('admin.settings.tax.rounding100') },
                  { value: '500', label: t('admin.settings.tax.rounding500') },
                  { value: '1000', label: t('admin.settings.tax.rounding1000') },
                ]}
              />
            </Field>
          </div>

          <div className="grid gap-4 border-t border-line pt-4 md:grid-cols-3">
            <div className="flex items-center pt-2">
              <Switch
                id={`${idPrefix}-sc-enabled`}
                checked={serviceChargeEnabled}
                onCheckedChange={setServiceChargeEnabled}
                label={t('admin.settings.tax.serviceChargeEnabledLabel')}
              />
            </div>

            <Field
              label={t('admin.settings.tax.serviceChargeRateLabel')}
              htmlFor={`${idPrefix}-sc-rate`}
              error={serviceChargeRateError ?? undefined}
            >
              <Input
                id={`${idPrefix}-sc-rate`}
                value={serviceChargeRate}
                invalid={Boolean(serviceChargeRateError)}
                onChange={(e) => {
                  setServiceChargeRate(e.target.value)
                  setServiceChargeRateError(null)
                }}
                disabled={!serviceChargeEnabled}
              />
            </Field>

            <div className="flex items-center pt-2">
              <Switch
                id={`${idPrefix}-sc-taxable`}
                checked={serviceChargeTaxable}
                onCheckedChange={setServiceChargeTaxable}
                disabled={!serviceChargeEnabled}
                label={t('admin.settings.tax.serviceChargeTaxableLabel')}
              />
            </div>
          </div>

          <div className="flex justify-end">
            <Button type="submit" variant="primary" loading={isPending}>
              {t('admin.settings.tax.saveButton')}
            </Button>
          </div>
        </form>
      </Card>

      <TaxRateHistorySection
        outletId={tax.outletId}
        taxRates={taxRates}
        isPending={isPending}
        onAddTaxRate={onAddTaxRate}
      />

      <TaxChangeConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        tax={tax}
        taxRates={taxRates}
        draft={draft}
        isPending={isPending}
        onConfirm={() => void doSave()}
      />
    </div>
  )
}
