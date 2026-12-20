import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useTranslate } from '~/hooks/use-translate'
import {
  Button,
  Dialog,
  Field,
  IconButton,
  Input,
  Plus,
  Select,
  Trash2,
  useToast,
} from '~/components/ui'
import { convertToVariantsFn } from '~/functions/catalog/catalog-write.fn'
import { MAX_ACTIVE_SKUS_PER_PRODUCT, MAX_PRODUCT_ATTRIBUTES } from '~/modules/catalog/shared'
import { qk } from '~/queries/keys'

export interface ConvertToVariantsDialogProps {
  open: boolean
  onClose: () => void
  tenantSlug: string
  productId: string
  existingSkuCode: string
}

interface AttrDraftRow {
  id: string
  name: string
  valuesRaw: string
  existingIndex: number
}

function parseAttrValues(raw: string): string[] {
  return raw
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean)
}

export function ConvertToVariantsDialog({
  open,
  onClose,
  tenantSlug,
  productId,
  existingSkuCode,
}: ConvertToVariantsDialogProps) {
  const { t } = useTranslation()
  const translate = useTranslate()
  const toast = useToast()
  const queryClient = useQueryClient()
  const idPrefix = useId()
  const [rows, setRows] = useState<AttrDraftRow[]>([
    { id: 'row-1', name: '', valuesRaw: '', existingIndex: 0 },
  ])
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const mut = useMutation({
    retry: 0,
    mutationFn: convertToVariantsFn,
    onSuccess: (res) => {
      if (!res.ok) {
        setErrorMsg(translate(res.errorKey, res.errorParams))
        return
      }
      setErrorMsg(null)
      queryClient.invalidateQueries({ queryKey: qk.productDetail(tenantSlug, productId) })
      toast.show({ tone: 'success', message: t('admin.catalog.convertDone') })
      onClose()
    },
    onError: (err) => setErrorMsg(err.message),
  })

  const parsedRows = rows.map((r) => ({ ...r, values: parseAttrValues(r.valuesRaw) }))
  const totalCombos = parsedRows.reduce(
    (acc, r) => acc * (r.values.length > 0 ? r.values.length : 0),
    parsedRows.length > 0 ? 1 : 0,
  )
  const tooMany = totalCombos > MAX_ACTIVE_SKUS_PER_PRODUCT
  const newSkuCount = Math.max(0, totalCombos - 1)
  const validForm =
    parsedRows.every((r) => r.name.trim().length > 0 && r.values.length > 0) &&
    totalCombos >= 1 &&
    !tooMany

  function updateRow(idx: number, patch: Partial<AttrDraftRow>) {
    setRows((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row
        const next = { ...row, ...patch }
        const vals = parseAttrValues(next.valuesRaw)
        if (next.existingIndex >= vals.length) {
          next.existingIndex = 0
        }
        return next
      }),
    )
    setErrorMsg(null)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose()
      }}
      title={t('admin.catalog.convertToVariantsTitle')}
      description={t('admin.catalog.convertToVariantsIntro')}
      size="lg"
      footer={
        <div className="flex justify-end gap-3">
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            disabled={!validForm}
            loading={mut.isPending}
            onClick={() =>
              mut.mutate({
                data: {
                  productId,
                  attributes: parsedRows.map((r) => ({ name: r.name.trim(), values: r.values })),
                  existingSkuValueIndexes: parsedRows.map((r) => r.existingIndex),
                },
              })
            }
          >
            {t('admin.catalog.convertConfirm')}
          </Button>
        </div>
      }
    >
      <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto pr-1">
        {errorMsg ? (
          <p role="alert" className="text-body text-danger-ink">
            {errorMsg}
          </p>
        ) : null}

        <div className="flex flex-col gap-3">
          {parsedRows.map((row, i) => (
            <div
              key={row.id}
              className="flex flex-col gap-3 rounded-card border border-line bg-surface-subtle p-4"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-start">
                <Field
                  label={t('admin.catalog.convertAttrName', { n: i + 1 })}
                  htmlFor={`${idPrefix}-name-${row.id}`}
                >
                  <Input
                    id={`${idPrefix}-name-${row.id}`}
                    placeholder={t('admin.catalog.convertAttrNamePlaceholder')}
                    value={row.name}
                    onChange={(e) => updateRow(i, { name: e.target.value })}
                  />
                </Field>
                <Field
                  label={t('admin.catalog.convertAttrValues', { n: i + 1 })}
                  hint={t('admin.catalog.convertAttrValuesHint')}
                  htmlFor={`${idPrefix}-vals-${row.id}`}
                >
                  <Input
                    id={`${idPrefix}-vals-${row.id}`}
                    placeholder={t('admin.catalog.convertAttrValuesPlaceholder')}
                    value={row.valuesRaw}
                    onChange={(e) => updateRow(i, { valuesRaw: e.target.value })}
                  />
                </Field>
              </div>
              <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                  <Field
                    label={t('admin.catalog.convertExistingSkuValue', {
                      code: existingSkuCode,
                      attribute: row.name.trim() || String(i + 1),
                    })}
                    htmlFor={`${idPrefix}-sel-${row.id}`}
                  >
                    <Select
                      id={`${idPrefix}-sel-${row.id}`}
                      ariaLabel={t('admin.catalog.convertExistingSkuValue', {
                        code: existingSkuCode,
                        attribute: row.name.trim() || String(i + 1),
                      })}
                      placeholder={t('admin.catalog.convertExistingPlaceholder')}
                      value={row.values.length > 0 ? String(row.existingIndex) : undefined}
                      onValueChange={(v) => updateRow(i, { existingIndex: Number(v) })}
                      options={row.values.map((v, vIdx) => ({ value: String(vIdx), label: v }))}
                      disabled={row.values.length === 0}
                    />
                  </Field>
                </div>
                {rows.length > 1 ? (
                  <IconButton
                    variant="ghost"
                    size="md"
                    icon={<Trash2 className="size-4" />}
                    label={t('admin.catalog.deleteAction')}
                    onClick={() => setRows((prev) => prev.filter((_, idx) => idx !== i))}
                  />
                ) : null}
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          {rows.length < MAX_PRODUCT_ATTRIBUTES ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() =>
                setRows((prev) => [
                  ...prev,
                  { id: `row-${prev.length + 1}-${Date.now()}`, name: '', valuesRaw: '', existingIndex: 0 },
                ])
              }
            >
              <Plus className="size-4" />
              {t('admin.catalog.convertAddAttribute')}
            </Button>
          ) : (
            <span />
          )}

          {tooMany ? (
            <p role="alert" className="text-body-sm text-danger-ink">
              {t('admin.catalog.convertTooMany')}
            </p>
          ) : totalCombos >= 1 ? (
            <p className="text-body-sm font-medium text-ink-soft">
              {t('admin.catalog.convertSummary', { count: newSkuCount })}
            </p>
          ) : null}
        </div>
      </div>
    </Dialog>
  )
}
