import { useTranslation } from 'react-i18next'
import { outletOptionLabel } from '~/components/admin/outlet-option-label'
import { Checkbox, DateInput, Field, Input, Select } from '~/components/ui'
import type { GrFormErrorField, GrFormState } from './gr-form-state'
import type { useOutletOptions } from './stock-shared'

export interface GrHeaderFieldsProps {
  state: GrFormState
  updateState: (updater: (cur: GrFormState) => GrFormState) => void
  hasIssue: (field: GrFormErrorField) => boolean
  outlets: ReturnType<typeof useOutletOptions>
  suppliers: ReadonlyArray<{ id: string; name: string }>
  effectiveSupplierId: string
  copyNotice: 'supplierCleared' | null
  /** Today in the outlet's time zone, or '' while unknown. */
  outletToday: string
}

/** Document header of a goods receipt: outlet, supplier, supplier invoice and note. */
export function GrHeaderFields({
  state,
  updateState,
  hasIssue,
  outlets,
  suppliers,
  effectiveSupplierId,
  copyNotice,
  outletToday,
}: GrHeaderFieldsProps) {
  const { t } = useTranslation()

  return (
    <>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-12 md:items-start">
        <Field
          label={t('admin.stock.colOutlet')}
          htmlFor="gr-outlet"
          className="min-w-0 md:col-span-3"
          error={hasIssue('outlet') ? t('validation.selectRequired', { field: t('admin.stock.colOutlet') }) : undefined}
        >
          <Select
            id="gr-outlet"
            size="md"
            invalid={hasIssue('outlet')}
            disabled={state.id !== null}
            options={[
              { value: '', label: t('admin.stock.chooseOutlet') },
              ...outlets
                .filter((o) => o.isActive !== false || o.id === state.outletId)
                .map((o) => ({
                  value: o.id,
                  label: outletOptionLabel(t, o.name || o.code, o.isActive),
                })),
            ]}
            value={state.outletId}
            onValueChange={(v) => updateState((s) => ({ ...s, outletId: v }))}
          />
        </Field>
        <Field
          label={t('admin.stock.gr.supplier')}
          htmlFor="gr-supplier"
          className="min-w-0 md:col-span-3"
          error={hasIssue('supplier') ? t('validation.selectRequired', { field: t('admin.stock.gr.supplier') }) : undefined}
        >
          <Select
            id="gr-supplier"
            size="md"
            invalid={hasIssue('supplier')}
            options={[
              ...(copyNotice === 'supplierCleared' ? [{ value: '', label: t('admin.stock.chooseItem') }] : []),
              ...suppliers.map((s) => ({ value: s.id, label: s.name })),
            ]}
            value={effectiveSupplierId}
            onValueChange={(v) => updateState((s) => ({ ...s, supplierId: v }))}
          />
          {copyNotice === 'supplierCleared' && state.supplierId === '' ? (
            <p className="text-caption text-warning-ink" role="status">
              {t('admin.stock.copy.supplierCleared')}
            </p>
          ) : null}
        </Field>
        <div className="flex min-w-0 flex-col gap-2 md:col-span-3">
          {state.noInvoice ? (
            <Field
              label={t('admin.stock.gr.noInvoiceReason')}
              htmlFor="gr-no-inv-reason"
              error={
                hasIssue('noInvoiceReason')
                  ? t('validation.fieldRequired', { field: t('admin.stock.gr.noInvoiceReason') })
                  : undefined
              }
            >
              <Input
                id="gr-no-inv-reason"
                controlSize="md"
                invalid={hasIssue('noInvoiceReason')}
                className="w-full"
                maxLength={200}
                value={state.noInvoiceReason}
                onChange={(e) => updateState((s) => ({ ...s, noInvoiceReason: e.target.value }))}
              />
            </Field>
          ) : (
            <Field
              label={t('admin.stock.gr.invoiceNo')}
              htmlFor="gr-inv-no"
              error={hasIssue('supplierRef') ? t('admin.stock.err.invoiceRefRequired') : undefined}
            >
              <Input
                id="gr-inv-no"
                controlSize="md"
                invalid={hasIssue('supplierRef')}
                className="w-full"
                maxLength={60}
                value={state.supplierRef}
                onChange={(e) => updateState((s) => ({ ...s, supplierRef: e.target.value }))}
              />
            </Field>
          )}
          <Checkbox
            id="gr-no-invoice"
            label={t('admin.stock.gr.noInvoice')}
            checked={state.noInvoice}
            onCheckedChange={(checked) => updateState((s) => ({ ...s, noInvoice: checked }))}
            className="min-h-0"
          />
        </div>
        <Field label={t('admin.stock.gr.invoiceDate')} htmlFor="gr-inv-date" className="min-w-0 md:col-span-3">
          <DateInput
            id="gr-inv-date"
            className="w-full"
            value={state.supplierInvoiceDate}
            onChange={(v) => updateState((s) => ({ ...s, supplierInvoiceDate: v }))}
          />
          {outletToday !== '' && state.supplierInvoiceDate > outletToday ? (
            <p className="text-caption text-warning-ink" role="status">
              {t('admin.stock.gr.invoiceDateFuture')}
            </p>
          ) : null}
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-4">
        <Field label={t('admin.stock.gr.note')} htmlFor="gr-note" className="min-w-0">
          <Input
            id="gr-note"
            controlSize="md"
            className="w-full"
            maxLength={500}
            value={state.note}
            onChange={(e) => updateState((s) => ({ ...s, note: e.target.value }))}
          />
        </Field>
      </div>
    </>
  )
}
