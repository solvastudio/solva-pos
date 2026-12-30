import { useMutation } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { outletOptionLabel } from '~/components/admin/outlet-option-label'
import { DirtyBlocker } from '~/components/admin/DirtyBlocker'
import { Button, DateInput, Field, QTY_INPUT_INVALID, QtyInput, Select, useToast } from '~/components/ui'
import { lookupStockBarcodeFn } from '~/functions/inventory/stock-read.fn'
import { saveTransferDraftFn } from '~/functions/inventory/stock-write.fn'
import { useDirtyTracker } from '~/hooks/use-dirty-tracker'
import { StockSkuPicker } from './StockSkuPicker'
import type { SkuPickerOption } from '~/modules/catalog/shared'
import { BarcodeScanInput } from './BarcodeScanInput'
import { SkuPickButton } from '~/components/admin/SkuPickButton'
import { EMPTY_TRANSFER_FORM, type TransferFormInit } from './transfer-form-state'
import {
  addOneScanQty,
  formatSkuLabel,
  scanMatchesUnit,
  todayIso,
  unwrapAction,
  useFormIssues,
  useKnownSkus,
  useOutletOptions,
  useStockErrorToast,
  useStockInvalidate,
  useTransferDestinations,
  type FormIssue,
} from './stock-shared'

export interface TransferFormProps {
  /** Start values (a copy), or null for an empty form. */
  initial: TransferFormInit | null
  /** The draft was saved. The page decides where to go next. */
  onSaved: (saved: { id: string; docNo: string }) => void
  /** The member left the form without saving (Cancel button). */
  onClose: () => void
}

/** One-line transfer form (DESIGN SCR-A06). A new transfer is saved as a draft; it is sent from its detail page. */
export function TransferForm({ initial, onSaved, onClose }: TransferFormProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const outlets = useOutletOptions()
  const destinations = useTransferDestinations()
  const start = initial ?? EMPTY_TRANSFER_FORM

  const [fromId, setFromId] = useState(start.fromId)
  const [toId, setToId] = useState(start.toId)
  const [businessDate, setBusinessDate] = useState(() => todayIso())
  const [skuId, setSkuId] = useState(start.skuId)
  const [uom, setUom] = useState<{ id: string; code: string } | null>(start.uom)
  const [qty, setQty] = useState(start.qty)

  const lineSkuIds = useMemo(() => [skuId], [skuId])
  const { skus, remember, ensure } = useKnownSkus(lineSkuIds)
  const pickedSku = skus.find((s) => s.skuId === skuId)
  const [pickOpen, setPickOpen] = useState(false)
  const usedSkuIds = useMemo(() => new Set(skuId ? [skuId] : []), [skuId])

  const handlePicked = (picked: SkuPickerOption[]) => {
    const only = picked[0]
    if (!only) return
    remember(picked)
    setSkuId(only.skuId)
    setUom(null)
  }

  const { dirty, markSaved, touchProps } = useDirtyTracker({
    fromId,
    toId,
    businessDate,
    skuId,
    uomId: uom?.id ?? null,
    qty,
  })

  const fromLegalEntityId = destinations.find((d) => d.id === fromId)?.legalEntityId
  // An inactive outlet may send stock out but never receive it (BR-TNT-006).
  const destinationsFrom = (sourceId: string, entityId: string | undefined) =>
    destinations.filter((d) => d.id !== sourceId && d.legalEntityId === entityId && d.isActive !== false)
  const validDestinations = destinationsFrom(fromId, fromLegalEntityId)

  const handleFromChange = (nextFromId: string) => {
    setFromId(nextFromId)
    const nextEntity = destinations.find((d) => d.id === nextFromId)?.legalEntityId
    if (!destinationsFrom(nextFromId, nextEntity).some((d) => d.id === toId)) {
      setToId('')
    }
  }

  const handleScan = async (barcode: string): Promise<string | null> => {
    const match = await lookupStockBarcodeFn({ data: { barcode, ...(fromId ? { outletId: fromId } : {}) } })
    if (!match) return t('admin.stock.scanUnknown')
    const [scanned] = await ensure([match.skuId])
    if (!scanned || scanned.productType === 'MENU_FNB') return t('admin.stock.scanNotInList')
    if (skuId === match.skuId && scanMatchesUnit(uom?.id ?? '', match)) {
      const nextQty = addOneScanQty(qty)
      if (!nextQty) return t('admin.stock.scanQtyInvalid')
      setQty(nextQty)
      setUom({ id: match.uomId, code: match.uomCode })
      return null
    }
    setSkuId(match.skuId)
    setUom({ id: match.uomId, code: match.uomCode })
    setQty('1')
    return null
  }

  const saveMut = useMutation({
    mutationFn: async () => {
      const [sku] = await ensure([skuId])
      return unwrapAction(
        await saveTransferDraftFn({
          data: {
            fromOutletId: fromId,
            toOutletId: toId,
            businessDate,
            lines: [{ skuId, uomId: uom?.id ?? sku?.baseUomId ?? '', qtyInput: qty.trim() }],
          },
        }),
      )
    },
    onSuccess: async (res) => {
      markSaved()
      toast.show({ tone: 'success', message: t('admin.stock.gr.draftSaved', { docNo: res.docNo }) })
      await invalidate()
      onSaved({ id: res.id, docNo: res.docNo })
    },
    onError: showStockError,
  })

  const issues: FormIssue<'from' | 'to' | 'sku' | 'qty'>[] = []
  if (!fromId) issues.push({ field: 'from', focusId: 'tr-from' })
  if (!toId || toId === fromId) issues.push({ field: 'to', focusId: 'tr-to' })
  if (!skuId) issues.push({ field: 'sku', focusId: 'tr-sku' })
  if (qty.trim() === '' || qty === QTY_INPUT_INVALID) issues.push({ field: 'qty', focusId: 'tr-qty' })
  const form = useFormIssues(issues)
  const selectError = (field: 'from' | 'to' | 'sku', label: string) =>
    form.has(field) ? t('validation.selectRequired', { field: label }) : undefined

  return (
    <section
      aria-label={t('admin.stock.transferFormTitle')}
      className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4"
      {...touchProps}
    >
      <DirtyBlocker dirty={dirty} />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
        <Field label={t('admin.stock.colFrom')} htmlFor="tr-from" error={selectError('from', t('admin.stock.colFrom'))}>
          <Select
            id="tr-from"
            size="md"
            invalid={form.has('from')}
            options={[
              { value: '', label: t('admin.stock.chooseOutlet') },
              ...outlets.map((o) => ({
                value: o.id,
                label: outletOptionLabel(t, o.name || o.code, o.isActive),
              })),
            ]}
            value={fromId}
            onValueChange={handleFromChange}
          />
        </Field>
        <Field label={t('admin.stock.colTo')} htmlFor="tr-to" error={selectError('to', t('admin.stock.colTo'))}>
          <Select
            id="tr-to"
            size="md"
            invalid={form.has('to')}
            options={[
              { value: '', label: t('admin.stock.chooseOutlet') },
              ...validDestinations.map((o) => ({ value: o.id, label: o.name || o.code })),
            ]}
            value={toId}
            onValueChange={setToId}
          />
        </Field>
        <Field label={t('admin.stock.colDate')} htmlFor="tr-date">
          <DateInput id="tr-date" className="w-full" value={businessDate} onChange={setBusinessDate} />
        </Field>
        <Field label={t('admin.stock.colItem')} htmlFor="tr-sku" error={selectError('sku', t('admin.stock.colItem'))}>
          <SkuPickButton
            id="tr-sku"
            ariaLabel={t('admin.stock.colItem')}
            label={pickedSku ? formatSkuLabel(pickedSku) : null}
            placeholder={t('admin.skuPicker.pickItem')}
            invalid={form.has('sku')}
            onClick={() => setPickOpen(true)}
          />
        </Field>
      </div>
      <BarcodeScanInput id="tr-scan" onScan={handleScan} />
      {uom ? <p className="text-caption text-ink-muted">{t('admin.stock.lineUnit', { uom: uom.code })}</p> : null}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field
          label={t('admin.stock.colQty')}
          htmlFor="tr-qty"
          className="max-w-xs"
          error={
            form.has('qty') && qty.trim() === ''
              ? t('validation.fieldRequired', { field: t('admin.stock.colQty') })
              : undefined
          }
        >
          <QtyInput id="tr-qty" invalid={form.has('qty')} value={qty} onChange={setQty} />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="md" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            size="md"
            loading={saveMut.isPending}
            onClick={() => form.guard() && saveMut.mutate()}
          >
            {t('admin.stock.gr.saveDraft')}
          </Button>
        </div>
      </div>

      <StockSkuPicker
        open={pickOpen}
        onOpenChange={setPickOpen}
        adding={false}
        replacingFilled={skuId !== ''}
        takenSkuIds={usedSkuIds}
        outletId={fromId}
        onConfirm={handlePicked}
      />
    </section>
  )
}
