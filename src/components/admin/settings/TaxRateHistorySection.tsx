import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Card, DataTable, DateInput, Dialog, Field, Input, Select, type DataTableColumn } from '~/components/ui'
import type { AddTaxRateInput, TaxRateHistoryView } from '~/modules/identity/shared'

export interface TaxRateHistorySectionProps {
  readonly outletId: string
  readonly taxRates: readonly TaxRateHistoryView[]
  readonly isPending: boolean
  readonly onAddTaxRate: (input: AddTaxRateInput) => Promise<void>
}

/** Rate history table with the dialog that adds a rate taking effect from a given date. */
export function TaxRateHistorySection({ outletId, taxRates, isPending, onAddTaxRate }: TaxRateHistorySectionProps) {
  const { t } = useTranslation()
  const idPrefix = useId()
  const [addRateOpen, setAddRateOpen] = useState(false)
  const [rateFieldErrors, setRateFieldErrors] = useState<Record<string, string>>({})
  const [newTaxCode, setNewTaxCode] = useState<'PPN' | 'PB1'>('PPN')
  const [newTaxScope, setNewTaxScope] = useState<'OUTLET' | 'GLOBAL'>('OUTLET')
  const [newTaxRate, setNewTaxRate] = useState('11.0000')
  const [newEffectiveFrom, setNewEffectiveFrom] = useState(() => {
    const tomorrow = new Date(Date.now() + 86_400_000)
    return tomorrow.toISOString().slice(0, 10)
  })

  const columns: readonly DataTableColumn<TaxRateHistoryView>[] = [
    {
      id: 'taxCode',
      header: t('admin.settings.tax.colCode'),
      cell: (row) => <span className="font-mono font-semibold text-ink">{row.taxCode}</span>,
    },
    {
      id: 'scope',
      header: t('admin.settings.tax.colScope'),
      cell: (row) => (
        <span className="text-body-sm text-ink">
          {row.outletId ? t('admin.settings.tax.scopeOutlet') : t('admin.settings.tax.scopeGlobal')}
        </span>
      ),
    },
    {
      id: 'effectiveFrom',
      header: t('admin.settings.tax.colEffectiveFrom'),
      cell: (row) => <span className="font-mono text-caption text-ink">{row.effectiveFrom}</span>,
    },
    {
      id: 'rate',
      header: t('admin.settings.tax.colRate'),
      align: 'right',
      numeric: true,
      cell: (row) => <span className="font-mono text-body-sm text-ink">{row.rate}</span>,
    },
  ]

  const handleAddRate = async (event: React.FormEvent) => {
    event.preventDefault()
    const nextErrors: Record<string, string> = {}
    const cleanRate = newTaxRate.trim()
    const rateNum = Number(cleanRate)
    if (!cleanRate) {
      nextErrors.rate = t('validation.fieldRequired', {
        field: t('admin.settings.tax.ratePctLabel'),
      })
    } else if (!Number.isFinite(rateNum) || rateNum < 0) {
      nextErrors.rate = t('validation.nonNegativeNumber')
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newEffectiveFrom.trim())) {
      nextErrors.effectiveFrom = t('validation.dateIso')
    }
    if (Object.keys(nextErrors).length > 0) {
      setRateFieldErrors(nextErrors)
      return
    }
    setRateFieldErrors({})
    await onAddTaxRate({
      outletId: newTaxScope === 'OUTLET' ? outletId : null,
      taxCode: newTaxCode,
      rate: cleanRate,
      effectiveFrom: newEffectiveFrom.trim(),
    })
    setAddRateOpen(false)
  }

  return (
    <>
      <Card className="flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-h3 font-semibold text-ink">
              {t('admin.settings.tax.ratesHeading')}
            </h3>
            <p className="text-caption text-ink-soft">{t('admin.settings.tax.ratesHint')}</p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => setAddRateOpen(true)}>
            {t('admin.settings.tax.addRateButton')}
          </Button>
        </div>

        <DataTable
          caption={t('admin.settings.tax.ratesHeading')}
          columns={columns}
          rows={taxRates}
          getRowKey={(r) => r.id}
          emptyTitle={t('admin.settings.tax.ratesHeading')}
        />
      </Card>

      <Dialog
        open={addRateOpen}
        onOpenChange={setAddRateOpen}
        title={t('admin.settings.tax.addRateButton')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAddRateOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              loading={isPending}
              onClick={(e) => void handleAddRate(e)}
            >
              {t('common.save')}
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void handleAddRate(e)} className="flex flex-col gap-4">
          <Field label={t('admin.settings.tax.taxCodeLabel')} htmlFor={`${idPrefix}-new-code`}>
            <Select
              id={`${idPrefix}-new-code`}
              value={newTaxCode}
              onValueChange={(v) => setNewTaxCode(v as 'PPN' | 'PB1')}
              options={[
                { value: 'PPN', label: t('admin.settings.tax.profilePPN') },
                { value: 'PB1', label: t('admin.settings.tax.profilePB1') },
              ]}
            />
          </Field>

          <Field label={t('admin.settings.tax.scopeLabel')} htmlFor={`${idPrefix}-new-scope`}>
            <Select
              id={`${idPrefix}-new-scope`}
              value={newTaxScope}
              onValueChange={(v) => setNewTaxScope(v as 'OUTLET' | 'GLOBAL')}
              options={[
                { value: 'OUTLET', label: t('admin.settings.tax.scopeOutlet') },
                { value: 'GLOBAL', label: t('admin.settings.tax.scopeGlobal') },
              ]}
            />
          </Field>

          <Field
            label={t('admin.settings.tax.ratePctLabel')}
            htmlFor={`${idPrefix}-new-rate`}
            error={rateFieldErrors.rate}
          >
            <Input
              id={`${idPrefix}-new-rate`}
              value={newTaxRate}
              invalid={Boolean(rateFieldErrors.rate)}
              onChange={(e) => {
                setNewTaxRate(e.target.value)
                setRateFieldErrors((prev) => (prev.rate ? { ...prev, rate: '' } : prev))
              }}
            />
          </Field>

          <Field
            label={t('admin.settings.tax.effectiveFromLabel')}
            htmlFor={`${idPrefix}-new-effective`}
            error={rateFieldErrors.effectiveFrom}
          >
            <DateInput
              id={`${idPrefix}-new-effective`}
              value={newEffectiveFrom}
              onChange={(v) => {
                setNewEffectiveFrom(v)
                setRateFieldErrors((prev) =>
                  prev.effectiveFrom ? { ...prev, effectiveFrom: '' } : prev,
                )
              }}
            />
          </Field>
        </form>
      </Dialog>
    </>
  )
}
