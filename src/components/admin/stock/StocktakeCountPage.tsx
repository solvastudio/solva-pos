import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DirtyBlocker } from '~/components/admin/DirtyBlocker'
import { Button, Field, QTY_INPUT_INVALID, QtyInput, useToast } from '~/components/ui'
import { lookupStockBarcodeFn } from '~/functions/inventory/stock-read.fn'
import { saveStocktakeCountsFn } from '~/functions/inventory/stock-write.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useDirtyTracker } from '~/hooks/use-dirty-tracker'
import { useLang } from '~/hooks/use-lang'
import { stockDocListPath } from '~/lib/admin-nav/stock-docs'
import { formatQtyText } from '~/lib/kernel'
import { stocktakeDetailQueryOptions } from '~/queries/stock.queries'
import { BarcodeScanInput } from './BarcodeScanInput'
import { CancelDraftDialog } from './CancelDraftDialog'
import { StockDocPageHeader } from './StockDocPageHeader'
import { useStockBackTarget } from './stock-doc-route'
import { unwrapAction, useFormIssues, useStockErrorToast, useStockInvalidate } from './stock-shared'
import { useStockDocNavigate } from './use-stock-doc-navigate'

export interface StocktakeCountPageProps {
  id: string
  back: string | undefined
}

const LIST = stockDocListPath('stocktakes')

export function StocktakeCountPage({ id, back }: StocktakeCountPageProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const goTo = useStockDocNavigate()
  const backTarget = useStockBackTarget(back, LIST)
  const detailQuery = useQuery(stocktakeDetailQueryOptions(slug, id))
  const [counts, setCounts] = useState<Record<string, string>>({})
  const [cancelOpen, setCancelOpen] = useState(false)
  const { dirty, markSaved, touchProps } = useDirtyTracker(counts)
  const d = detailQuery.data

  const saveMut = useMutation({
    mutationFn: async () => {
      const entries = (d?.lines ?? [])
        .filter((l) => (counts[l.lineId] ?? '').trim() !== '')
        .map((l) => ({ lineId: l.lineId, countedQty: counts[l.lineId]!.trim() }))
      return unwrapAction(await saveStocktakeCountsFn({ data: { id, counts: entries } }))
    },
    onSuccess: async () => {
      markSaved()
      toast.show({ tone: 'success', message: t('admin.stock.countsSaved') })
      await invalidate()
    },
    onError: showStockError,
  })

  const badLine = (d?.lines ?? []).find((l) => counts[l.lineId] === QTY_INPUT_INVALID)
  const form = useFormIssues<'qty'>(badLine ? [{ field: 'qty', focusId: `cnt-${badLine.lineId}` }] : [])

  const handleScan = async (barcode: string): Promise<string | null> => {
    const match = await lookupStockBarcodeFn({ data: { barcode, ...(d ? { outletId: d.outletId } : {}) } })
    if (!match) return t('admin.stock.scanUnknown')
    const line = (d?.lines ?? []).find((l) => l.skuId === match.skuId)
    if (!line) return t('admin.stock.scanNotInStocktake')
    const input = document.getElementById(`cnt-${line.lineId}`) as HTMLInputElement | null
    input?.focus()
    input?.select()
    input?.scrollIntoView?.({ block: 'center' })
    return null
  }

  const actions = d ? (
    <>
      <Button variant="secondary" size="md" onClick={() => setCancelOpen(true)}>
        {t('admin.stock.cancel.button')}
      </Button>
      <Button
        variant="primary"
        size="md"
        loading={saveMut.isPending}
        onClick={() => form.guard() && saveMut.mutate()}
      >
        {t('admin.stock.saveCountsAction')}
      </Button>
    </>
  ) : undefined

  return (
    <div className="flex flex-col gap-4" {...touchProps}>
      <DirtyBlocker dirty={dirty} />
      <StockDocPageHeader
        title={t('admin.stock.countTitle')}
        description={d?.docNo}
        back={back}
        fallback={LIST}
        actions={actions}
      />
      <BarcodeScanInput id="cnt-scan" onScan={handleScan} />
      <div className="flex flex-col gap-3">
        {(d?.lines ?? []).map((l) => (
          <Field
            key={l.lineId}
            label={`${l.skuCode} — ${t('admin.stock.snapshotQty', { qty: formatQtyText(l.snapshotQty, locale) })}`}
            htmlFor={`cnt-${l.lineId}`}
          >
            <QtyInput
              id={`cnt-${l.lineId}`}
              value={counts[l.lineId] ?? l.countedQty ?? ''}
              onChange={(next) => setCounts((cur) => ({ ...cur, [l.lineId]: next }))}
            />
          </Field>
        ))}
      </div>
      {d && cancelOpen ? (
        <CancelDraftDialog
          open={cancelOpen}
          kind="STOCKTAKE"
          id={d.id}
          docNo={d.docNo}
          onClose={() => setCancelOpen(false)}
          onCanceled={() => {
            setCancelOpen(false)
            void goTo(backTarget.path, { replace: true, ignoreBlocker: true, search: backTarget.search })
          }}
        />
      ) : null}
    </div>
  )
}
