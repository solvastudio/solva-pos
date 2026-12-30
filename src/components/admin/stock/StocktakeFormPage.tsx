import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { outletOptionLabel } from '~/components/admin/outlet-option-label'
import { DirtyBlocker } from '~/components/admin/DirtyBlocker'
import { Button, DateInput, Field, Select, useToast } from '~/components/ui'
import { createStocktakeFn } from '~/functions/inventory/stock-write.fn'
import { useDirtyTracker } from '~/hooks/use-dirty-tracker'
import { stockDocEditPath, stockDocListPath } from '~/lib/admin-nav/stock-docs'
import { StockDocPageHeader } from './StockDocPageHeader'
import { useStockBackTarget } from './stock-doc-route'
import {
  todayIso,
  unwrapAction,
  useFormIssues,
  useOutletOptions,
  useStockErrorToast,
  useStockInvalidate,
} from './stock-shared'
import { useStockDocNavigate } from './use-stock-doc-navigate'

export interface StocktakeFormPageProps {
  /** Outlet taken from the copied stocktake (`?copyFrom=`); empty for a new one. */
  initialOutletId: string
  back: string | undefined
}

const LIST = stockDocListPath('stocktakes')

/** Creates a stocktake (all SKUs). The snapshot is taken on the server at creation. */
export function StocktakeFormPage({ initialOutletId, back }: StocktakeFormPageProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const outlets = useOutletOptions()
  const goTo = useStockDocNavigate()
  const backTarget = useStockBackTarget(back, LIST)
  const [outletId, setOutletId] = useState(initialOutletId)
  const [businessDate, setBusinessDate] = useState(() => todayIso())
  const { dirty, markSaved, touchProps } = useDirtyTracker({ outletId, businessDate })

  const createMut = useMutation({
    mutationFn: async () => unwrapAction(await createStocktakeFn({ data: { outletId, businessDate, scope: 'ALL' } })),
    onSuccess: async (res) => {
      markSaved()
      toast.show({ tone: 'success', message: t('admin.stock.stocktakeCreated', { docNo: res.docNo }) })
      await invalidate()
      // The new stocktake opens on its counting page.
      void goTo(stockDocEditPath('stocktakes', res.id), { replace: true, ignoreBlocker: true, search: { back } })
    },
    onError: showStockError,
  })

  const form = useFormIssues<'outlet'>(outletId ? [] : [{ field: 'outlet', focusId: 'sto-outlet' }])

  return (
    <div className="flex flex-col gap-4">
      <StockDocPageHeader title={t('admin.stock.stocktakeFormTitle')} back={back} fallback={LIST} />
      <section
        aria-label={t('admin.stock.stocktakeFormTitle')}
        className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4"
        {...touchProps}
      >
        <DirtyBlocker dirty={dirty} />
        <p className="text-body-sm text-ink-muted">{t('admin.stock.stocktakeHelp')}</p>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3 md:items-end">
          <Field
            label={t('admin.stock.colOutlet')}
            htmlFor="sto-outlet"
            error={form.has('outlet') ? t('validation.selectRequired', { field: t('admin.stock.colOutlet') }) : undefined}
          >
            <Select
              id="sto-outlet"
              size="md"
              invalid={form.has('outlet')}
              options={[
                { value: '', label: t('admin.stock.chooseOutlet') },
                ...outlets.map((o) => ({
                  value: o.id,
                  label: outletOptionLabel(t, o.name || o.code, o.isActive),
                })),
              ]}
              value={outletId}
              onValueChange={setOutletId}
            />
          </Field>
          <Field label={t('admin.stock.colDate')} htmlFor="sto-date">
            <DateInput id="sto-date" className="w-full" value={businessDate} onChange={setBusinessDate} />
          </Field>
          <div className="flex items-end gap-2">
            <Button variant="secondary" size="md" onClick={() => void goTo(backTarget.path, { search: backTarget.search })}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              size="md"
              loading={createMut.isPending}
              onClick={() => form.guard() && createMut.mutate()}
            >
              {t('admin.stock.createStocktakeAction')}
            </Button>
          </div>
        </div>
      </section>
    </div>
  )
}
