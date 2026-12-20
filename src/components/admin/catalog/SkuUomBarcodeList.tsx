import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useTranslate } from '~/hooks/use-translate'
import { Button, Chip, IconButton, Input, Trash2, useToast } from '~/components/ui'
import { checkBarcodeFn } from '~/functions/catalog/catalog-read.fn'
import { saveBarcodesFn } from '~/functions/catalog/catalog-write.fn'
import {
  MAX_BARCODES_PER_SKU_UOM,
  type BarcodeWarning,
  type SkuUomBarcodeView,
} from '~/modules/catalog/shared'
import { qk } from '~/queries/keys'

export interface SkuUomBarcodeListProps {
  tenantSlug: string
  productId: string
  skuUomId: string
  uomCode: string
  barcodes: readonly SkuUomBarcodeView[]
  canEditMaster: boolean
}

const WARNING_KEY: Record<BarcodeWarning, string> = {
  CHECK_DIGIT_INVALID: 'admin.catalog.barcodeCheckDigitWarning',
  SCALE_PREFIX_RESERVED: 'admin.catalog.barcodeScaleReservedWarning',
}

export function SkuUomBarcodeList({
  tenantSlug,
  productId,
  skuUomId,
  uomCode,
  barcodes,
  canEditMaster,
}: SkuUomBarcodeListProps) {
  const { t } = useTranslation()
  const translate = useTranslate()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState('')
  const [checking, setChecking] = useState(false)
  const [pendingWarnings, setPendingWarnings] = useState<{
    barcode: string
    warnings: readonly BarcodeWarning[]
  } | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const mut = useMutation({
    retry: 0,
    mutationFn: saveBarcodesFn,
    onSuccess: (res) => {
      if (!res.ok) {
        setErrorMsg(translate(res.errorKey, res.errorParams))
        return
      }
      setDraft('')
      setPendingWarnings(null)
      setErrorMsg(null)
      queryClient.invalidateQueries({ queryKey: qk.productDetail(tenantSlug, productId) })
      toast.show({ tone: 'success', message: t('admin.catalog.saved') })
    },
    onError: (err) => setErrorMsg(err.message),
  })

  const limitReached = barcodes.length >= MAX_BARCODES_PER_SKU_UOM
  const busy = checking || mut.isPending

  async function handleAddClick() {
    const clean = draft.trim()
    if (!clean || busy || limitReached) return
    setErrorMsg(null)
    setPendingWarnings(null)
    setChecking(true)
    try {
      const res = await checkBarcodeFn({ data: { barcode: clean, skuUomId } })
      if (res.status === 'TAKEN') {
        const product = res.holder
          ? res.holder.variantLabel
            ? `${res.holder.productName} — ${res.holder.variantLabel}`
            : res.holder.productName
          : ''
        setErrorMsg(t('admin.catalog.barcodeTakenBy', { product }))
        return
      }
      if (res.warnings.length > 0) {
        setPendingWarnings({ barcode: clean, warnings: res.warnings })
        return
      }
      mut.mutate({ data: { action: 'add', skuUomId, barcode: clean } })
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {barcodes.length === 0 ? (
        <p className="text-body-sm text-ink-soft">{t('admin.catalog.barcodeEmpty')}</p>
      ) : (
        <ul className="divide-y divide-line rounded-control border border-line bg-surface-subtle">
          {barcodes.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-body font-medium text-ink">{b.barcode}</span>
                {b.isPrimary ? (
                  <Chip status="active" label={t('admin.catalog.barcodePrimaryBadge')} />
                ) : null}
              </div>
              {canEditMaster ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {!b.isPrimary ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      loading={mut.isPending}
                      onClick={() => mut.mutate({ data: { action: 'setPrimary', id: b.id } })}
                    >
                      {t('admin.catalog.barcodeMakePrimary')}
                    </Button>
                  ) : null}
                  <IconButton
                    variant="ghost"
                    size="md"
                    disabled={busy}
                    icon={<Trash2 className="size-4" />}
                    label={t('admin.catalog.barcodeRemove', { barcode: b.barcode })}
                    onClick={() => mut.mutate({ data: { action: 'remove', id: b.id } })}
                  />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {errorMsg ? (
        <p role="alert" className="text-body text-danger-ink">
          {errorMsg}
        </p>
      ) : null}

      {pendingWarnings ? (
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-col gap-0.5">
            {pendingWarnings.warnings.map((w) => (
              <p key={w} className="text-body text-warning-ink">
                {t(WARNING_KEY[w] as never)}
              </p>
            ))}
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            loading={mut.isPending}
            onClick={() =>
              mut.mutate({ data: { action: 'add', skuUomId, barcode: pendingWarnings.barcode } })
            }
          >
            {t('admin.catalog.barcodeSaveAnyway')}
          </Button>
        </div>
      ) : null}

      {canEditMaster ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              controlSize="md"
              className="w-full sm:w-64"
              value={draft}
              placeholder={t('admin.catalog.barcodeAddPlaceholder')}
              aria-label={`${t('admin.catalog.barcodesLabel')} ${uomCode}`}
              disabled={limitReached || busy}
              onChange={(e) => {
                setDraft(e.target.value)
                setPendingWarnings(null)
                setErrorMsg(null)
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return
                e.preventDefault()
                void handleAddClick()
              }}
            />
            <Button
              type="button"
              size="md"
              disabled={limitReached || busy || !draft.trim()}
              loading={busy}
              onClick={() => void handleAddClick()}
            >
              {t('admin.catalog.barcodeAdd')}
            </Button>
            <Button
              type="button"
              size="md"
              variant="secondary"
              disabled={limitReached || busy}
              loading={mut.isPending}
              onClick={() => {
                setErrorMsg(null)
                setPendingWarnings(null)
                mut.mutate({ data: { action: 'generate', skuUomId } })
              }}
            >
              {t('admin.catalog.barcodeGenerate')}
            </Button>
          </div>
          {limitReached ? (
            <p className="text-caption text-ink-soft">{t('admin.catalog.barcodeLimitHint')}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
