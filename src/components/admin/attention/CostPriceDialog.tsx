import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  parseMoneyInput,
  unwrapAction,
  useFormIssues,
  useKnownSkus,
  useStockErrorToast,
  useStockInvalidate,
  type FormIssue,
} from '~/components/admin/stock/stock-shared'
import { Button, Checkbox, Dialog, Field, FieldError, Input, Select, useToast } from '~/components/ui'
import { correctCostFillFn, fillCostFn } from '~/functions/inventory/stock-write.fn'
import type { CostFillRow, UnknownCostRow } from '~/modules/inventory/public'

export type CostPriceTarget = { mode: 'fill'; row: UnknownCostRow } | { mode: 'correct'; fill: CostFillRow }

export interface CostPriceDialogProps {
  target: CostPriceTarget
  /** All balances without a cost; used to list the other outlets of the same item. */
  unknownRows: readonly UnknownCostRow[]
  onClose: () => void
}

export function CostPriceDialog({ target, unknownRows, onClose }: CostPriceDialogProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const item = target.mode === 'fill' ? target.row : target.fill
  const { skus } = useKnownSkus([item.skuId])
  // The options list only active items; an inactive one can still be priced in its base unit.
  const uoms = skus.find((s) => s.skuId === item.skuId)?.uoms ?? [
    { uomId: item.baseUomId, uomCode: item.baseUomCode, isBase: true },
  ]
  const outlets = unknownRows.filter((r) => r.skuId === item.skuId)

  const [pickedUomId, setUomId] = useState('')
  const uomId = pickedUomId || item.baseUomId
  const [price, setPrice] = useState('')
  const [isFree, setIsFree] = useState(false)
  const [allOutlets, setAllOutlets] = useState(true)
  const [outletIds, setOutletIds] = useState<readonly string[]>(target.mode === 'fill' ? [target.row.outletId] : [])
  const [reason, setReason] = useState('')

  const issues: FormIssue<'price' | 'outlets' | 'reason'>[] = []
  if (!isFree && !parseMoneyInput(price)) issues.push({ field: 'price', focusId: 'cost-price' })
  if (target.mode === 'fill' && !allOutlets && outletIds.length === 0) {
    issues.push({ field: 'outlets', focusId: 'cost-all-outlets' })
  }
  if (target.mode === 'correct' && reason.trim() === '') issues.push({ field: 'reason', focusId: 'cost-reason' })
  const form = useFormIssues(issues)

  const saveMut = useMutation({
    mutationFn: async () => {
      const common = { uomId, unitPrice: isFree ? null : parseMoneyInput(price), isFree }
      if (target.mode === 'fill') {
        unwrapAction(
          await fillCostFn({
            data: { ...common, skuId: item.skuId, outletIds: allOutlets ? null : [...outletIds] },
          }),
        )
      } else {
        unwrapAction(
          await correctCostFillFn({ data: { ...common, fillId: target.fill.fillId, reason: reason.trim() } }),
        )
      }
    },
    onSuccess: async () => {
      toast.show({ tone: 'success', message: t('admin.attention.costs.saved') })
      await invalidate()
      onClose()
    },
    onError: showStockError,
  })

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={target.mode === 'fill' ? t('admin.attention.costs.fillTitle') : t('admin.attention.costs.correctTitle')}
      description={`${item.skuCode} — ${item.productName}`}
      size="sm"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="md" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            size="md"
            loading={saveMut.isPending}
            onClick={() => {
              if (form.guard()) saveMut.mutate()
            }}
          >
            {t('admin.attention.costs.save')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('admin.stock.opening.unit')} htmlFor="cost-uom">
          <Select
            id="cost-uom"
            size="md"
            options={uoms.map((u) => ({ value: u.uomId, label: u.uomCode }))}
            value={uomId}
            onValueChange={setUomId}
          />
        </Field>
        <Field
          label={t('admin.stock.opening.unitPrice')}
          htmlFor="cost-price"
          error={form.has('price') ? t('admin.stock.err.costPriceRequired') : undefined}
        >
          <Input
            id="cost-price"
            controlSize="md"
            inputMode="numeric"
            invalid={form.has('price')}
            disabled={isFree}
            value={isFree ? '' : price}
            onChange={(e) => setPrice(e.target.value.replace(/[^\d]/g, ''))}
          />
        </Field>
        <Checkbox label={t('admin.stock.opening.isFree')} checked={isFree} onCheckedChange={setIsFree} />

        {target.mode === 'fill' && outlets.length > 1 ? (
          <div className="flex flex-col gap-1">
            <Checkbox
              id="cost-all-outlets"
              label={t('admin.attention.costs.allOutlets', { count: outlets.length })}
              checked={allOutlets}
              onCheckedChange={setAllOutlets}
            />
            {allOutlets
              ? null
              : outlets.map((o) => (
                  <Checkbox
                    key={o.outletId}
                    label={o.outletName}
                    checked={outletIds.includes(o.outletId)}
                    onCheckedChange={(checked) =>
                      setOutletIds((cur) => (checked ? [...cur, o.outletId] : cur.filter((id) => id !== o.outletId)))
                    }
                  />
                ))}
            {form.has('outlets') ? <FieldError>{t('admin.attention.costs.pickOutlet')}</FieldError> : null}
          </div>
        ) : null}

        {target.mode === 'correct' ? (
          <Field
            label={t('admin.attention.costs.reason')}
            htmlFor="cost-reason"
            error={form.has('reason') ? t('validation.required') : undefined}
          >
            <Input
              id="cost-reason"
              controlSize="md"
              invalid={form.has('reason')}
              maxLength={200}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
        ) : null}
      </div>
    </Dialog>
  )
}
