import { useQuery } from '@tanstack/react-query'
import type { Dispatch, SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { outletOptionLabel } from '~/components/admin/outlet-option-label'
import { Field, Select } from '~/components/ui'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { STOCK_ADJUSTMENT_REASONS, type StockAdjustmentReason } from '~/modules/inventory/shared'
import { adjustableProductionOrdersQueryOptions } from '~/queries/stock.queries'
import { setReason, type AdjFormState } from './adj-form-state'
import { useOutletOptions } from './stock-shared'

export interface AdjHeaderFieldsProps {
  state: AdjFormState
  onChange: Dispatch<SetStateAction<AdjFormState>>
  errors: { outlet: boolean; productionOrder: boolean }
}

/** Outlet, reason and, for a production correction, the order being corrected. */
export function AdjHeaderFields({ state, onChange, errors }: AdjHeaderFieldsProps) {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const outlets = useOutletOptions()
  const productionOrdersQuery = useQuery(
    adjustableProductionOrdersQueryOptions(slug, state.reason === 'KOREKSI_PRODUKSI' ? state.outletId : ''),
  )
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <Field
        label={t('admin.stock.colOutlet')}
        htmlFor="adj-outlet"
        className="min-w-0"
        error={errors.outlet ? t('validation.selectRequired', { field: t('admin.stock.colOutlet') }) : undefined}
      >
        <Select
          id="adj-outlet"
          size="md"
          invalid={errors.outlet}
          disabled={state.id !== null}
          options={[
            { value: '', label: t('admin.stock.chooseOutlet') },
            ...outlets.map((o) => ({
              value: o.id,
              label: outletOptionLabel(t, o.name || o.code, o.isActive),
            })),
          ]}
          value={state.outletId}
          onValueChange={(v) => onChange((cur) => ({ ...cur, outletId: v, productionOrderId: null }))}
        />
      </Field>
      <Field label={t('admin.stock.adj.reasonLabel')} htmlFor="adj-reason" className="min-w-0">
        <Select
          id="adj-reason"
          size="md"
          options={STOCK_ADJUSTMENT_REASONS.map((r) => ({
            value: r,
            label: t(`admin.stock.adj.reason.${r}`),
          }))}
          value={state.reason}
          onValueChange={(v) => onChange((cur) => setReason(cur, v as StockAdjustmentReason))}
        />
      </Field>
      {state.reason === 'KOREKSI_PRODUKSI' ? (
        <Field
          label={t('admin.stock.adj.productionOrderLabel')}
          htmlFor="adj-production"
          className="min-w-0 md:col-span-2"
          error={errors.productionOrder ? t('admin.stock.err.adjProductionRequired') : undefined}
        >
          <Select
            id="adj-production"
            size="md"
            invalid={errors.productionOrder}
            options={[
              { value: '', label: t('admin.stock.adj.productionOrderChoose') },
              ...(productionOrdersQuery.data ?? []).map((o) => ({
                value: o.id,
                label: `${o.docNo} — ${o.outputName} (${o.businessDate})`,
              })),
            ]}
            value={state.productionOrderId ?? ''}
            onValueChange={(v) => onChange((cur) => ({ ...cur, productionOrderId: v === '' ? null : v }))}
          />
          <p className="mt-1 text-caption text-ink-soft">{t('admin.stock.adj.productionHelp')}</p>
          {state.outletId && productionOrdersQuery.isSuccess && productionOrdersQuery.data.length === 0 ? (
            <p className="mt-1 text-caption text-ink-soft">{t('admin.stock.adj.productionOrderNone')}</p>
          ) : null}
        </Field>
      ) : null}
    </div>
  )
}
