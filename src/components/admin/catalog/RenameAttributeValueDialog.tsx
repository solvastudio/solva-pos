import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useTranslate } from '~/hooks/use-translate'
import { Button, Dialog, Field, Input, useToast } from '~/components/ui'
import { previewAttributeValueRenameFn } from '~/functions/catalog/catalog-read.fn'
import { saveVariantsFn } from '~/functions/catalog/catalog-write.fn'
import type { AttributeValueRenamePreview } from '~/modules/catalog/shared'
import { qk } from '~/queries/keys'

export interface RenameAttributeValueDialogProps {
  tenantSlug: string
  productId: string
  attributeValueId: string
  currentValue: string
  onClose: () => void
}

export function RenameAttributeValueDialog({
  tenantSlug,
  productId,
  attributeValueId,
  currentValue,
  onClose,
}: RenameAttributeValueDialogProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()
  const inputId = useId()
  const [value, setValue] = useState(currentValue)
  const [preview, setPreview] = useState<AttributeValueRenamePreview | null>(null)
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const translate = useTranslate()

  const saveMutation = useMutation({
    retry: 0,
    mutationFn: saveVariantsFn,
    onSuccess: (res) => {
      if (!res.ok) {
        setErrorMsg(translate(res.errorKey, res.errorParams))
        return
      }
      setErrorMsg(null)
      queryClient.invalidateQueries({ queryKey: qk.productDetail(tenantSlug, productId) })
      toast.show({ tone: 'success', message: t('admin.catalog.renameValueDone') })
      onClose()
    },
    onError: (err) => setErrorMsg(err.message),
  })

  const trimmed = value.trim()
  const canContinue = trimmed.length > 0 && trimmed !== currentValue && !loadingPreview

  async function handleNext() {
    setErrorMsg(null)
    setLoadingPreview(true)
    try {
      const res = await previewAttributeValueRenameFn({
        data: { productId, attributeValueId, value: trimmed },
      })
      setPreview(res)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setErrorMsg(msg.startsWith('admin.') ? t(msg as never) : msg)
    } finally {
      setLoadingPreview(false)
    }
  }

  function handleSave(renameSkuCodes: boolean) {
    setErrorMsg(null)
    saveMutation.mutate({
      data: {
        action: 'renameValue',
        productId,
        attributeValueId,
        value: trimmed,
        renameSkuCodes,
      },
    })
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t('admin.catalog.renameValueTitle')}
    >
      {preview === null ? (
        <div className="flex flex-col gap-4">
          <Field label={t('admin.catalog.renameValueLabel')} htmlFor={inputId}>
            <Input
              id={inputId}
              value={value}
              maxLength={40}
              onChange={(e) => {
                setValue(e.target.value)
                setErrorMsg(null)
              }}
            />
          </Field>
          {errorMsg ? (
            <p role="alert" className="text-body text-danger-ink">
              {errorMsg}
            </p>
          ) : null}
          <div className="flex justify-end gap-3">
            <Button type="button" variant="secondary" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="button" disabled={!canContinue} loading={loadingPreview} onClick={handleNext}>
              {t('admin.catalog.renameValueNext')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-body text-ink">
            {t('admin.catalog.renameValueBody', { from: preview.oldValue, to: trimmed })}
          </p>
          <p className="text-body text-ink-soft">
            {t('admin.catalog.renameValueLabelsInfo', { count: preview.plan.labels.length })}
          </p>
          {preview.plan.rename.length > 0 ? (
            <div className="flex flex-col gap-1">
              <p className="text-caption font-semibold text-ink">
                {t('admin.catalog.renameValueCodesTitle')}
              </p>
              <ul className="max-h-64 divide-y divide-line overflow-y-auto rounded-sm border border-line">
                {preview.plan.rename.map((r) => (
                  <li key={r.id} className="px-3 py-2 font-mono text-caption text-ink">
                    {t('admin.catalog.skuPrefixRenameItem', { from: r.from, to: r.to })}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {preview.plan.skipped.length > 0 ? (
            <div className="flex flex-col gap-1">
              <p className="text-caption font-semibold text-ink-soft">
                {t('admin.catalog.skuPrefixSkippedTitle', { count: preview.plan.skipped.length })}
              </p>
              <ul className="flex flex-col gap-1">
                {preview.plan.skipped.map((s) => (
                  <li key={s.id} className="font-mono text-caption text-ink-soft">
                    {t(
                      s.reason === 'CODE_CONFLICT'
                        ? 'admin.catalog.renameValueSkippedConflict'
                        : 'admin.catalog.renameValueSkippedManual',
                      { code: s.skuCode },
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {errorMsg ? (
            <p role="alert" className="text-body text-danger-ink">
              {errorMsg}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-3">
            <Button type="button" variant="secondary" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              loading={saveMutation.isPending}
              onClick={() => handleSave(false)}
            >
              {t('admin.catalog.renameValueLabelsOnly')}
            </Button>
            <Button
              type="button"
              disabled={preview.plan.rename.length === 0}
              loading={saveMutation.isPending}
              onClick={() => handleSave(true)}
            >
              {t('admin.catalog.renameValueApplyCodes')}
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  )
}
