import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useTranslate } from '~/hooks/use-translate'
import { Button, Dialog, useToast } from '~/components/ui'
import { previewConvertToSingleFn } from '~/functions/catalog/catalog-read.fn'
import { convertToSingleFn } from '~/functions/catalog/catalog-write.fn'
import type { ConvertToSingleBlockReason } from '~/modules/catalog/shared'
import { qk } from '~/queries/keys'

export interface ConvertToSingleDialogProps {
  open: boolean
  onClose: () => void
  tenantSlug: string
  productId: string
}

function blockReasonText(
  t: (k: string, p?: Record<string, string | number>) => string,
  reason: ConvertToSingleBlockReason | null,
  activeSkuCount: number,
): string {
  if (reason === 'ACTIVE_SKU_COUNT') {
    return t('admin.catalog.convertNeedsOneActiveSku', { count: activeSkuCount })
  }
  if (reason === 'SKU_CODE_TOO_LONG') {
    return t('admin.catalog.convertSkuCodeTooLong')
  }
  return t('admin.catalog.notVariantProduct')
}

export function ConvertToSingleDialog({
  open,
  onClose,
  tenantSlug,
  productId,
}: ConvertToSingleDialogProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const translate = useTranslate()

  const preview = useQuery({
    queryKey: ['convertToSinglePreview', tenantSlug, productId],
    queryFn: () => previewConvertToSingleFn({ data: { productId } }),
    enabled: open,
    staleTime: 0,
  })

  const mut = useMutation({
    retry: 0,
    mutationFn: convertToSingleFn,
    onSuccess: (res) => {
      if (!res.ok) {
        setErrorMsg(translate(res.errorKey, res.errorParams))
        return
      }
      setErrorMsg(null)
      queryClient.invalidateQueries({ queryKey: qk.productDetail(tenantSlug, productId) })
      toast.show({ tone: 'success', message: t('admin.catalog.convertToSingleDone') })
      onClose()
    },
    onError: (err) => setErrorMsg(err.message),
  })

  const data = preview.data
  const canSubmit = Boolean(data?.canConvert && data.remainingSku && data.newProductCode)

  return (
    <Dialog open={open} onOpenChange={(v) => (!v ? onClose() : undefined)} title={t('admin.catalog.convertToSingleTitle')}>
      <div className="flex flex-col gap-4">
        {preview.isLoading ? (
          <p className="text-body text-ink-soft">{t('common.loading')}</p>
        ) : preview.isError ? (
          <p role="alert" className="text-body text-danger-ink">
            {preview.error instanceof Error ? preview.error.message : String(preview.error)}
          </p>
        ) : data && !data.canConvert ? (
          <p role="alert" className="text-body text-danger-ink">
            {blockReasonText(translate, data.blockReason, data.activeSkuCount)}
          </p>
        ) : data && data.remainingSku && data.newProductCode ? (
          <>
            <p className="text-body text-ink">
              {t('admin.catalog.convertToSingleSummary', {
                sku: data.remainingSku.skuCode,
                label: data.remainingSku.variantLabel ?? '',
              })}
            </p>
            <p className="text-body text-ink">
              {t('admin.catalog.convertToSingleCode', { code: data.newProductCode })}
            </p>
            {data.foldedOverrideCount > 0 ? (
              <p className="text-body text-ink-soft">
                {t('admin.catalog.convertToSingleFolded', { count: data.foldedOverrideCount })}
              </p>
            ) : null}
            {data.stockWarnings.length > 0 ? (
              <div className="rounded-sm border border-warning-line bg-warning-soft p-3">
                <p className="text-body font-semibold text-warning-ink">
                  {t('admin.catalog.convertToSingleStockWarning')}
                </p>
                <ul className="mt-1 list-disc pl-5 text-body-sm text-warning-ink">
                  {data.stockWarnings.map((w) => (
                    <li key={`${w.skuCode}-${w.outletCode}`}>
                      {t('admin.catalog.convertToSingleStockItem', {
                        sku: w.skuCode,
                        outlet: w.outletCode,
                        qty: w.qty,
                      })}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        ) : null}

        {errorMsg ? (
          <p role="alert" className="text-body text-danger-ink">
            {errorMsg}
          </p>
        ) : null}

        <div className="flex justify-end gap-3">
          <Button type="button" variant="secondary" onClick={onClose}>
            {canSubmit ? t('common.cancel') : t('common.close')}
          </Button>
          {canSubmit ? (
            <Button
              type="button"
              loading={mut.isPending}
              onClick={() => mut.mutate({ data: { productId } })}
            >
              {t('admin.catalog.convertToSingleConfirm')}
            </Button>
          ) : null}
        </div>
      </div>
    </Dialog>
  )
}
