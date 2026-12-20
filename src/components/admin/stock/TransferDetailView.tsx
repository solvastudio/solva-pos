import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TenantPathLink } from '~/components/layout/TenantLink'
import { Button, Chip, useToast } from '~/components/ui'
import { buttonVariants } from '~/components/ui/Button'
import { sendTransferFn } from '~/functions/inventory/stock-write.fn'
import { useCurrentBack } from '~/hooks/use-current-back'
import { useTranslate } from '~/hooks/use-translate'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useLang } from '~/hooks/use-lang'
import { stockDocListPath, stockDocNewPath } from '~/lib/admin-nav/stock-docs'
import { formatBusinessDate, formatQtyText } from '~/lib/kernel'
import { transferDetailQueryOptions } from '~/queries/stock.queries'
import { CancelDraftDialog } from './CancelDraftDialog'
import { ReceiveTransferDialog } from './ReceiveTransferDialog'
import { StockDocPageHeader } from './StockDocPageHeader'
import {
  formatOutletName,
  formatSkuLabel,
  stockDocStatusChip,
  stockDocStatusLabel,
  unwrapAction,
  useOutletOptions,
  useStockErrorToast,
  useStockInvalidate,
  useTransferDestinations,
} from './stock-shared'

export interface TransferDetailViewProps {
  id: string
  /** The validated `?back` value of the page. */
  back: string | undefined
}

export function TransferDetailView({ id, back }: TransferDetailViewProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const translate = useTranslate()
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const outlets = useOutletOptions()
  const destinations = useTransferDestinations()
  const currentBack = useCurrentBack()
  const [cancelOpen, setCancelOpen] = useState(false)
  const [receiveOpen, setReceiveOpen] = useState(false)

  const detailQuery = useQuery(transferDetailQueryOptions(slug, id))
  const d = detailQuery.data

  const sendMut = useMutation({
    mutationFn: async () => unwrapAction(await sendTransferFn({ data: { id } })),
    onSuccess: async (res) => {
      toast.show({ tone: 'success', message: t('admin.stock.transferSent', { docNo: res.docNo }) })
      await invalidate()
    },
    onError: showStockError,
  })

  const outletLabel = (outletId: string) =>
    formatOutletName([...destinations, ...outlets], outletId, t('admin.stock.otherOutlet'))
  // Sending and copying need access to the source outlet; receiving needs access to the destination outlet.
  const hasSource = d ? outlets.some((o) => o.id === d.fromOutletId) : false
  const hasDestination = d ? outlets.some((o) => o.id === d.toOutletId) : false
  const canSend = d?.status === 'DRAFT' && hasSource
  const canReceive = d?.status === 'SENT' && hasDestination
  const canCopy = d !== undefined && ['SENT', 'RECEIVED', 'CANCELED'].includes(d.status) && hasSource
  const secondary = buttonVariants({ variant: 'secondary', size: 'md' })

  const actions = d ? (
    <>
      {canSend ? (
        <>
          <Button variant="secondary" size="md" onClick={() => setCancelOpen(true)}>
            {t('admin.stock.cancel.button')}
          </Button>
          <Button variant="primary" size="md" loading={sendMut.isPending} onClick={() => sendMut.mutate()}>
            {t('admin.stock.sendTransferAction')}
          </Button>
        </>
      ) : null}
      {canReceive ? (
        <Button variant="primary" size="md" onClick={() => setReceiveOpen(true)}>
          {t('admin.stock.receiveAction')}
        </Button>
      ) : null}
      {canCopy && d.lines.length === 1 ? (
        <TenantPathLink
          path={stockDocNewPath('transfers')}
          search={{ copyFrom: d.id, back: currentBack }}
          className={secondary}
        >
          {t('admin.stock.copy.button')}
        </TenantPathLink>
      ) : null}
      {canCopy && d.lines.length !== 1 ? (
        <Button
          variant="secondary"
          size="md"
          onClick={() => toast.show({ tone: 'info', message: t('admin.stock.copy.multiLineTransfer') })}
        >
          {t('admin.stock.copy.button')}
        </Button>
      ) : null}
    </>
  ) : undefined

  return (
    <div className="flex flex-col gap-4">
      <StockDocPageHeader
        title={d ? t('admin.stock.transferDetailTitle', { docNo: d.docNo }) : t('common.loading')}
        description={d ? `${outletLabel(d.fromOutletId)} → ${outletLabel(d.toOutletId)}` : undefined}
        back={back}
        fallback={stockDocListPath('transfers')}
        actions={actions}
      />
      {d ? (
        <div className="flex flex-col gap-4 text-body-sm">
          <div className="flex flex-wrap items-center gap-3">
            <Chip status={stockDocStatusChip(d.status)} label={stockDocStatusLabel(translate, d.status)} size="sm" />
            <span className="text-ink-soft">{formatBusinessDate(d.businessDate, locale)}</span>
          </div>
          {d.status === 'CANCELED' && d.cancelReason ? (
            <p className="text-ink-soft">{t('admin.stock.cancel.reasonShown', { reason: d.cancelReason })}</p>
          ) : null}
          <section aria-label={t('admin.stock.transferLinesTitle')} className="flex flex-col gap-2">
            <h2 className="text-h3 font-semibold text-ink">{t('admin.stock.transferLinesTitle')}</h2>
            {d.lines.map((l) => (
              <div
                key={l.lineId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line px-3 py-2"
              >
                <span>{formatSkuLabel(l)}</span>
                <span className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                  <span>{`${formatQtyText(l.qtyInput, locale)} ${l.uomCode}`}</span>
                  {d.status === 'RECEIVED' && l.qtyReceivedBase !== null ? (
                    <span className="text-ink-soft">
                      {t('admin.stock.receivedQty', { qty: formatQtyText(l.qtyReceivedBase, locale) })}
                    </span>
                  ) : null}
                </span>
              </div>
            ))}
          </section>
        </div>
      ) : null}
      {d && cancelOpen ? (
        <CancelDraftDialog
          open={cancelOpen}
          kind="TRANSFER"
          id={d.id}
          docNo={d.docNo}
          onClose={() => setCancelOpen(false)}
          onCanceled={() => setCancelOpen(false)}
        />
      ) : null}
      {receiveOpen ? <ReceiveTransferDialog transferId={id} onClose={() => setReceiveOpen(false)} /> : null}
    </div>
  )
}
