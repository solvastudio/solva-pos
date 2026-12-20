import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TenantPathLink } from '~/components/layout/TenantLink'
import { Button, Chip, Dialog, useToast } from '~/components/ui'
import { buttonVariants } from '~/components/ui/Button'
import { postStocktakeFn } from '~/functions/inventory/stock-write.fn'
import { useCurrentBack } from '~/hooks/use-current-back'
import { useTranslate } from '~/hooks/use-translate'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useLang } from '~/hooks/use-lang'
import { stockDocEditPath, stockDocListPath, stockDocNewPath } from '~/lib/admin-nav/stock-docs'
import { formatQtyText } from '~/lib/kernel'
import { stocktakeDetailQueryOptions } from '~/queries/stock.queries'
import { CancelDraftDialog } from './CancelDraftDialog'
import { StockDocPageHeader } from './StockDocPageHeader'
import {
  formatOutletName,
  stockDocStatusChip,
  stockDocStatusLabel,
  unwrapAction,
  useOutletOptions,
  useStockErrorToast,
  useStockInvalidate,
} from './stock-shared'

export interface StocktakeDetailViewProps {
  id: string
  back: string | undefined
}

export function StocktakeDetailView({ id, back }: StocktakeDetailViewProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const translate = useTranslate()
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const outlets = useOutletOptions()
  const currentBack = useCurrentBack()
  const [postOpen, setPostOpen] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  const d = useQuery(stocktakeDetailQueryOptions(slug, id)).data

  const postMut = useMutation({
    mutationFn: async () => unwrapAction(await postStocktakeFn({ data: { id } })),
    onSuccess: async (res) => {
      setPostOpen(false)
      toast.show({ tone: 'success', message: t('admin.stock.stocktakePosted', { docNo: res.docNo }) })
      await invalidate()
    },
    onError: (err) => {
      setPostOpen(false)
      showStockError(err)
    },
  })

  const secondary = buttonVariants({ variant: 'secondary', size: 'md' })
  const actions = d ? (
    <>
      {d.status === 'DRAFT' ? (
        <>
          <Button variant="secondary" size="md" onClick={() => setCancelOpen(true)}>
            {t('admin.stock.cancel.button')}
          </Button>
          <TenantPathLink path={stockDocEditPath('stocktakes', d.id)} search={{ back }} className={secondary}>
            {t('admin.stock.countAction')}
          </TenantPathLink>
          <Button variant="primary" size="md" onClick={() => setPostOpen(true)}>
            {t('admin.stock.postStocktakeAction')}
          </Button>
        </>
      ) : null}
      {d.status === 'CANCELED' ? (
        <TenantPathLink
          path={stockDocNewPath('stocktakes')}
          search={{ copyFrom: d.id, back: currentBack }}
          className={secondary}
        >
          {t('admin.stock.copy.button')}
        </TenantPathLink>
      ) : null}
    </>
  ) : undefined

  return (
    <div className="flex flex-col gap-4">
      <StockDocPageHeader
        title={d ? t('admin.stock.stocktakeDetailTitle', { docNo: d.docNo }) : t('common.loading')}
        description={d ? formatOutletName(outlets, d.outletId, t('admin.stock.otherOutlet')) : undefined}
        back={back}
        fallback={stockDocListPath('stocktakes')}
        actions={actions}
      />
      {d ? (
        <div className="flex flex-col gap-3 text-body-sm">
          <div>
            <Chip status={stockDocStatusChip(d.status)} label={stockDocStatusLabel(translate, d.status)} size="sm" />
          </div>
          {d.lines.map((l) => (
            <div
              key={l.lineId}
              className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line px-3 py-2"
            >
              <span>{`${l.skuCode} — ${l.productName}`}</span>
              <span className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                <span>{t('admin.stock.snapshotQty', { qty: formatQtyText(l.snapshotQty, locale) })}</span>
                <span>
                  {l.countedQty === null
                    ? t('admin.stock.notCounted')
                    : t('admin.stock.countedQty', { qty: formatQtyText(l.countedQty, locale) })}
                </span>
                {l.deltaQty !== null ? (
                  <span className="text-ink-soft">
                    {t('admin.stock.deltaQty', { qty: formatQtyText(l.deltaQty, locale) })}
                  </span>
                ) : null}
              </span>
            </div>
          ))}
        </div>
      ) : null}
      {d && cancelOpen ? (
        <CancelDraftDialog
          open={cancelOpen}
          kind="STOCKTAKE"
          id={d.id}
          docNo={d.docNo}
          onClose={() => setCancelOpen(false)}
          onCanceled={() => setCancelOpen(false)}
        />
      ) : null}
      <Dialog
        open={postOpen}
        onOpenChange={(open) => !open && setPostOpen(false)}
        title={t('admin.stock.postStocktakeTitle')}
        description={t('admin.stock.postStocktakeDescription')}
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="md" onClick={() => setPostOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" size="md" loading={postMut.isPending} onClick={() => postMut.mutate()}>
              {t('admin.stock.postStocktakeConfirm')}
            </Button>
          </div>
        }
      >
        <span />
      </Dialog>
    </div>
  )
}
