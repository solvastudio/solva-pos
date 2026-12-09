import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Dialog, Field, Input, QTY_INPUT_INVALID, QtyInput, useToast } from '~/components/ui'
import { receiveTransferFn } from '~/functions/inventory/stock-write.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useLang } from '~/hooks/use-lang'
import { formatQtyText } from '~/lib/kernel'
import { transferDetailQueryOptions } from '~/queries/stock.queries'
import { unwrapAction, useFormIssues, useStockErrorToast, useStockInvalidate, type FormIssue } from './stock-shared'

export function ReceiveTransferDialog({ transferId, onClose }: { transferId: string; onClose: () => void }) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const detailQuery = useQuery(transferDetailQueryOptions(slug, transferId))
  const [received, setReceived] = useState<Record<string, string>>({})
  const [closeReason, setCloseReason] = useState('')

  const receiveMut = useMutation({
    mutationFn: async () => {
      const d = detailQuery.data!
      const allZero = d.lines.every((l) => Number(received[l.lineId] ?? '0') === 0)
      return unwrapAction(
        await receiveTransferFn({
          data: {
            id: d.id,
            lines: d.lines.map((l) => ({ lineId: l.lineId, qtyReceivedBase: (received[l.lineId] ?? '0').trim() || '0' })),
            closeReasonCode: allZero ? 'OTHER' : null,
            closeReasonText: allZero ? closeReason.trim() : null,
          },
        }),
      )
    },
    onSuccess: async (res) => {
      toast.show({ tone: 'success', message: t('admin.stock.transferReceived', { docNo: res.docNo }) })
      await invalidate()
      onClose()
    },
    onError: showStockError,
  })

  const d = detailQuery.data
  const badLine = (d?.lines ?? []).find((l) => received[l.lineId] === QTY_INPUT_INVALID)
  const allZero = (d?.lines ?? []).every((l) => Number(received[l.lineId] ?? '0') === 0)
  const receiveIssues: FormIssue<'qty' | 'closeReason'>[] = []
  if (badLine) receiveIssues.push({ field: 'qty', focusId: `rcv-${badLine.lineId}` })
  if (allZero && closeReason.trim() === '') receiveIssues.push({ field: 'closeReason', focusId: 'rcv-reason' })
  const receiveForm = useFormIssues(receiveIssues)
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('admin.stock.receiveTitle')}
      description={d ? d.docNo : undefined}
      size="md"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="md" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            size="md"
            disabled={!d}
            loading={receiveMut.isPending}
            onClick={() => receiveForm.guard() && receiveMut.mutate()}
          >
            {t('admin.stock.receiveConfirm')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {(d?.lines ?? []).map((l) => {
          return (
            <Field key={l.lineId} label={`${l.skuCode} — ${t('admin.stock.sentQty', { qty: formatQtyText(l.qtySentBase, locale) })}`} htmlFor={`rcv-${l.lineId}`}>
              <QtyInput
                id={`rcv-${l.lineId}`}
                value={received[l.lineId] ?? ''}
                onChange={(next) => setReceived((cur) => ({ ...cur, [l.lineId]: next }))}
              />
            </Field>
          )
        })}
        <Field
          label={t('admin.stock.closeReason')}
          htmlFor="rcv-reason"
          hint={t('admin.stock.closeReasonHint')}
          error={receiveForm.has('closeReason') ? t('admin.stock.err.closeReasonRequired') : undefined}
        >
          <Input id="rcv-reason" invalid={receiveForm.has('closeReason')} value={closeReason} maxLength={200} onChange={(e) => setCloseReason(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  )
}
