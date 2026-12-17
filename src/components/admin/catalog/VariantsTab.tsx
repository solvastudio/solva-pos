import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Button,
  Chip,
  DataTable,
  Dialog,
  Field,
  IconButton,
  Input,
  PencilLine,
  Plus,
  Switch,
  Trash2,
  useToast,
} from '~/components/ui'
import { saveVariantsFn } from '~/functions/catalog/catalog-write.fn'
import { useReportDirty } from '~/hooks/use-report-dirty'
import type { AdminProductDetail } from '~/modules/catalog/shared'
import { qk } from '~/queries/keys'
import { ConvertToSingleDialog } from './ConvertToSingleDialog'
import { ConvertToVariantsDialog } from './ConvertToVariantsDialog'
import { RenameAttributeValueDialog } from './RenameAttributeValueDialog'

export interface VariantsTabProps {
  tenantSlug: string
  detail: AdminProductDetail
  canEditMaster: boolean
  onDirtyChange?: (dirty: boolean) => void
}

export function VariantsTab({
  tenantSlug,
  detail,
  canEditMaster,
  onDirtyChange,
}: VariantsTabProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [newValues, setNewValues] = useState<Record<string, string>>({})
  const [skuDrafts, setSkuDrafts] = useState<Record<string, string>>({})
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [convertOpen, setConvertOpen] = useState(false)
  const [convertSingleOpen, setConvertSingleOpen] = useState(false)
  const [renaming, setRenaming] = useState<{
    id: string
    value: string
  } | null>(null)
  const [removing, setRemoving] = useState<{ id: string; value: string } | null>(null)
  /** Attributes whose "add value" button was pressed with an empty input. */
  const [emptyAdds, setEmptyAdds] = useState<Record<string, boolean>>({})

  const activeSkuCount = detail.skus.filter((s) => s.isActive).length
  const removingSkuCount = detail.skuAttributeLinks.filter(
    (l) => l.attributeValueId === removing?.id,
  ).length

  const skuCodeDirty = detail.skus.some((s) => {
    const draft = skuDrafts[s.id]
    return draft !== undefined && draft.trim() !== s.skuCode
  })
  useReportDirty(
    skuCodeDirty || Object.values(newValues).some((v) => v.trim() !== ''),
    onDirtyChange,
  )

  const mutate = useMutation({
    retry: 0,
    mutationFn: saveVariantsFn,
    onSuccess: (res) => {
      if (!res.ok) {
        setErrorMsg(t(res.errorKey as never))
        return
      }
      setErrorMsg(null)
      queryClient.invalidateQueries({
        queryKey: qk.productDetail(tenantSlug, detail.product.id),
      })
      toast.show({ tone: 'success', message: t('admin.catalog.saved') })
    },
    onError: (err) => setErrorMsg(err.message),
  })

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-body text-ink-soft">{t('admin.catalog.variantModeHint')}</p>
        {canEditMaster ? (
          detail.product.hasVariants ? (
            <div className="flex flex-col items-start gap-1 sm:items-end">
              <Button
                type="button"
                size="md"
                variant="secondary"
                disabled={activeSkuCount !== 1}
                aria-describedby={activeSkuCount !== 1 ? 'convert-single-reason' : undefined}
                onClick={() => setConvertSingleOpen(true)}
              >
                {t('admin.catalog.convertToSingle')}
              </Button>
              {activeSkuCount !== 1 ? (
                <p id="convert-single-reason" className="text-caption text-ink-muted">
                  {t('admin.catalog.convertNeedsOneActiveSku', { count: activeSkuCount })}
                </p>
              ) : null}
            </div>
          ) : (
            <Button type="button" size="md" variant="secondary" onClick={() => setConvertOpen(true)}>
              {t('admin.catalog.convertToVariants')}
            </Button>
          )
        ) : null}
      </div>

      {!detail.product.hasVariants && canEditMaster ? (
        <ConvertToVariantsDialog
          open={convertOpen}
          onClose={() => setConvertOpen(false)}
          tenantSlug={tenantSlug}
          productId={detail.product.id}
          existingSkuCode={detail.skus[0]?.skuCode ?? detail.product.code}
        />
      ) : null}

      {detail.product.hasVariants && canEditMaster ? (
        <ConvertToSingleDialog
          open={convertSingleOpen}
          onClose={() => setConvertSingleOpen(false)}
          tenantSlug={tenantSlug}
          productId={detail.product.id}
        />
      ) : null}

      {errorMsg ? (
        <p role="alert" className="text-body text-danger-ink">
          {errorMsg}
        </p>
      ) : null}

      {detail.attributes.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {detail.attributes.map(({ attribute, values }) => {
            const inputId = `add-value-${attribute.id}`
            const draft = newValues[attribute.id] ?? ''
            const error =
              emptyAdds[attribute.id] && !draft.trim() ? t('validation.required') : undefined
            return (
              <div key={attribute.id} className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4">
                <h3 className="text-h3 font-semibold text-ink">{attribute.name}</h3>
                <div className="flex flex-wrap gap-2">
                  {values.map((val) => (
                    <span
                      key={val.id}
                      className="inline-flex items-center rounded-control border border-line bg-surface-sunken pl-3 text-body text-ink"
                    >
                      <span className="mr-1">{val.value}</span>
                      {canEditMaster ? (
                        <IconButton
                          label={t('admin.catalog.renameValueAction', { value: val.value })}
                          icon={<PencilLine className="size-4" />}
                          disabled={mutate.isPending}
                          onClick={() => setRenaming({ id: val.id, value: val.value })}
                        />
                      ) : null}
                      {canEditMaster && values.length > 1 ? (
                        <IconButton
                          label={`${t('admin.catalog.deleteAction')} ${val.value}`}
                          icon={<Trash2 className="size-4" />}
                          variant="danger-ghost"
                          disabled={mutate.isPending}
                          onClick={() => setRemoving({ id: val.id, value: val.value })}
                        />
                      ) : null}
                    </span>
                  ))}
                </div>
                {canEditMaster && detail.skus.length < 100 ? (
                  <Field
                    label={t('admin.catalog.variantAddValueLabel', { attribute: attribute.name })}
                    htmlFor={inputId}
                    error={error}
                  >
                    <div className="flex items-center gap-2">
                      <Input
                        id={inputId}
                        controlSize="md"
                        className="flex-1"
                        value={draft}
                        invalid={Boolean(error)}
                        aria-describedby={error ? `${inputId}-error` : undefined}
                        onChange={(e) =>
                          setNewValues((prev) => ({ ...prev, [attribute.id]: e.target.value }))
                        }
                      />
                      <Button
                        type="button"
                        size="md"
                        loading={mutate.isPending}
                        onClick={() => {
                          const val = draft.trim()
                          setEmptyAdds((prev) => ({ ...prev, [attribute.id]: !val }))
                          if (!val) {
                            document.getElementById(inputId)?.focus()
                            return
                          }
                          mutate.mutate({
                            data: {
                              action: 'addValue',
                              productId: detail.product.id,
                              attributeId: attribute.id,
                              value: val,
                            },
                          })
                          setNewValues((prev) => ({ ...prev, [attribute.id]: '' }))
                        }}
                      >
                        <Plus className="size-4" />
                        {t('admin.catalog.variantAddButton')}
                      </Button>
                    </div>
                  </Field>
                ) : null}
              </div>
            )
          })}
        </div>
      ) : null}

      {removing ? (
        <Dialog
          open
          alert
          size="sm"
          onOpenChange={(open) => (!open ? setRemoving(null) : undefined)}
          onOpenAutoFocus={(e) => {
            // Destructive confirmation: focus starts on Cancel (DESIGN 5.1).
            e.preventDefault()
            document.getElementById('remove-value-cancel')?.focus()
          }}
          title={t('admin.catalog.removeValueTitle', { value: removing.value })}
          description={t('admin.catalog.removeValueBody', { count: removingSkuCount })}
          footer={
            <>
              <Button id="remove-value-cancel" size="md" variant="secondary" onClick={() => setRemoving(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                size="md"
                variant="danger"
                onClick={() => {
                  mutate.mutate({
                    data: {
                      action: 'removeValue',
                      productId: detail.product.id,
                      attributeValueId: removing.id,
                    },
                  })
                  setRemoving(null)
                }}
              >
                {t('admin.catalog.removeValueConfirm')}
              </Button>
            </>
          }
        />
      ) : null}

      <DataTable
        caption={t('admin.catalog.tabVariants')}
        rows={detail.skus}
        getRowKey={(s) => s.id}
        // A product holds at most 100 active SKUs, so the editor stays on one page.
        pageSize={Math.max(100, detail.skus.length)}
        emptyTitle={t('admin.catalog.tabVariants')}
        columns={[
          {
            id: 'code',
            header: t('admin.catalog.skuCodeCol'),
            cell: (s) => {
              const draft = skuDrafts[s.id] ?? s.skuCode
              return canEditMaster && detail.product.hasVariants ? (
                <div className="flex items-center gap-2">
                  <Input
                    controlSize="md"
                    value={draft}
                    aria-label={`${t('admin.catalog.skuCodeCol')} ${s.variantLabel ?? s.skuCode}`}
                    onChange={(e) =>
                      setSkuDrafts((prev) => ({ ...prev, [s.id]: e.target.value }))
                    }
                  />
                  {draft !== s.skuCode ? (
                    <Button
                      type="button"
                      size="md"
                      loading={mutate.isPending}
                      onClick={() =>
                        mutate.mutate({
                          data: { action: 'updateSku', skuId: s.id, skuCode: draft.trim() },
                        })
                      }
                    >
                      {t('common.save')}
                    </Button>
                  ) : null}
                </div>
              ) : (
                <span className="font-mono">{s.skuCode}</span>
              )
            },
          },
          {
            id: 'variant',
            header: t('admin.catalog.variantLabelCol'),
            cell: (s) =>
              s.variantLabel ?? (
                <Chip status="base_unit" label={t('admin.catalog.baseUomRowBadge')} />
              ),
          },
          {
            id: 'status',
            header: t('admin.catalog.skuStatusCol'),
            // Without variants the status follows the product; only a legacy inactive SKU can be re-enabled.
            cell: (s) =>
              !detail.product.hasVariants && s.isActive ? (
                <span className="text-ink">{t('common.active')}</span>
              ) : (
                <Switch
                  label={s.isActive ? t('common.active') : t('common.inactive')}
                  checked={s.isActive}
                  disabled={!canEditMaster || mutate.isPending}
                  onCheckedChange={(checked) =>
                    mutate.mutate({
                      data: { action: 'updateSku', skuId: s.id, isActive: checked },
                    })
                  }
                />
              ),
          },
        ]}
      />

      {!detail.product.hasVariants ? (
        <p className="text-caption text-ink-soft">
          {t('admin.catalog.defaultSkuCodeFollowsProduct')}{' '}
          {t('admin.catalog.defaultSkuStatusFollowsProduct')}
        </p>
      ) : null}

      {renaming ? (
        <RenameAttributeValueDialog
          tenantSlug={tenantSlug}
          productId={detail.product.id}
          attributeValueId={renaming.id}
          currentValue={renaming.value}
          onClose={() => setRenaming(null)}
        />
      ) : null}
    </div>
  )
}
