import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Checkbox, Chip, DateInput, Dialog, Field, Input, Select, SidePanel, useToast } from '~/components/ui'
import { getGrFn, listSuppliersFn } from '~/functions/inventory/stock-read.fn'
import { updateGrHeaderFn } from '~/functions/inventory/stock-write.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { formatBusinessDate, formatMoney, formatQtyText, toMoney, type LocaleId } from '~/lib/kernel'
import {
  formatOutletName,
  stockDocStatusChip,
  stockDocStatusLabel,
  unwrapAction,
  useOutletOptions,
  useStockErrorToast,
  useStockInvalidate,
} from './stock-shared'
import { grLinePricePair } from './gr-form-state'
import { useStockDocsNav } from './stock-docs-context'

export interface GrDetailPanelProps {
  grId: string | null
  canViewCost: boolean
  canCostAdjust: boolean
  onCopy?: (detail: NonNullable<Awaited<ReturnType<typeof getGrFn>>>) => void
  onClose: () => void
}

export function GrDetailPanel({ grId, canViewCost, canCostAdjust, onCopy, onClose }: GrDetailPanelProps) {
  const { t, i18n } = useTranslation()
  const locale: LocaleId = i18n.language === 'en-US' ? 'en-US' : 'id-ID'
  const translate = t as (k: string) => string
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const docsNav = useStockDocsNav()
  const outlets = useOutletOptions()
  const suppliersQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'suppliers', true],
    queryFn: () => listSuppliersFn({ data: { includeInactive: true } }),
  })

  const detailQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'gr', grId],
    queryFn: () => getGrFn({ data: { id: grId! } }),
    enabled: grId !== null,
  })

  const [editOpen, setEditOpen] = useState(false)
  const [supplierId, setSupplierId] = useState('')
  const [noInvoice, setNoInvoice] = useState(false)
  const [supplierRef, setSupplierRef] = useState('')
  const [noInvoiceReason, setNoInvoiceReason] = useState('')
  const [supplierInvoiceDate, setSupplierInvoiceDate] = useState('')
  const [note, setNote] = useState('')

  const d = detailQuery.data
  const suppliers = suppliersQuery.data ?? []
  const dash = t('common.dash')
  const fmt = (n: number) => formatMoney(toMoney(n), locale)
  const supplierName = d ? (suppliers.find((s) => s.id === d.supplierId)?.name ?? dash) : dash

  const openCorrectHeader = () => {
    if (!d) return
    setSupplierId(d.supplierId)
    setNoInvoice(d.noInvoiceReason !== null && d.supplierRef === null)
    setSupplierRef(d.supplierRef ?? '')
    setNoInvoiceReason(d.noInvoiceReason ?? '')
    setSupplierInvoiceDate(d.supplierInvoiceDate ?? '')
    setNote(d.note ?? '')
    setEditOpen(true)
  }

  const correctMut = useMutation({
    mutationFn: async () =>
      unwrapAction(
        await updateGrHeaderFn({
          data: {
            id: d!.id,
            supplierId,
            supplierRef: noInvoice ? null : supplierRef.trim() || null,
            noInvoiceReason: noInvoice ? noInvoiceReason.trim() || null : null,
            supplierInvoiceDate: supplierInvoiceDate.trim() || null,
            note: note.trim() || null,
          },
        }),
      ),
    onSuccess: async () => {
      setEditOpen(false)
      toast.show({ tone: 'success', message: t('admin.stock.gr.headerCorrected', { docNo: d?.docNo ?? '' }) })
      await detailQuery.refetch()
      await invalidate()
    },
    onError: showStockError,
  })

  return (
    <>
      <SidePanel
        open={grId !== null}
        onOpenChange={(open) => !open && onClose()}
        title={d ? t('admin.stock.gr.detailTitle', { docNo: d.docNo }) : t('common.loading')}
        description={d ? formatOutletName(outlets, d.outletId, t('admin.stock.otherOutlet')) : undefined}
        footer={
          d &&
          ((onCopy && (d.status === 'POSTED' || d.status === 'CANCELED')) ||
            (canCostAdjust && d.status === 'POSTED')) ? (
            <div className="flex flex-wrap justify-end gap-2">
              {onCopy && (d.status === 'POSTED' || d.status === 'CANCELED') ? (
                <Button variant="secondary" size="md" onClick={() => onCopy(d)}>
                  {t('admin.stock.copy.button')}
                </Button>
              ) : null}
              {canCostAdjust && d.status === 'POSTED' ? (
                <>
                  {docsNav ? (
                    <>
                      <Button
                        variant="secondary"
                        size="md"
                        onClick={() => {
                          docsNav.openGrAdjustment(d.id)
                          onClose()
                        }}
                      >
                        {t('admin.stock.gra.createFromGr')}
                      </Button>
                      <Button
                        variant="secondary"
                        size="md"
                        onClick={() => {
                          docsNav.openPurchaseReturn(d.id)
                          onClose()
                        }}
                      >
                        {t('admin.stock.grr.createFromGr')}
                      </Button>
                    </>
                  ) : null}
                  <Button variant="secondary" size="md" onClick={openCorrectHeader}>
                    {t('admin.stock.gr.correctHeader')}
                  </Button>
                </>
              ) : null}
            </div>
          ) : undefined
        }
      >
        {d ? (
          <div className="flex flex-col gap-4 text-body-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Chip status={stockDocStatusChip(d.status)} label={stockDocStatusLabel(translate, d.status)} size="sm" />
              {d.cancelReason ? (
                <span className="text-body-sm text-ink-soft">
                  {t('admin.stock.cancel.reasonShown', { reason: d.cancelReason })}
                </span>
              ) : null}
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-control border border-line p-3">
              <div>
                <dt className="text-caption text-ink-soft">{t('admin.stock.gr.supplier')}</dt>
                <dd>{supplierName}</dd>
              </div>
              <div>
                <dt className="text-caption text-ink-soft">{t('admin.stock.colDate')}</dt>
                <dd>{formatBusinessDate(d.businessDate, locale)}</dd>
              </div>
              <div>
                <dt className="text-caption text-ink-soft">{t('admin.stock.gr.invoiceNo')}</dt>
                <dd>{d.supplierRef ?? `${t('admin.stock.gr.noInvoiceShort')}: ${d.noInvoiceReason ?? dash}`}</dd>
              </div>
              <div>
                <dt className="text-caption text-ink-soft">{t('admin.stock.gr.invoiceDate')}</dt>
                <dd>{d.supplierInvoiceDate ? formatBusinessDate(d.supplierInvoiceDate, locale) : dash}</dd>
              </div>
              <div>
                <dt className="text-caption text-ink-soft">{t('admin.stock.gr.isPkp')}</dt>
                <dd>
                  {d.isPkp === null
                    ? dash
                    : d.isPkp
                      ? t('admin.settings.legalEntity.pkpYes')
                      : t('admin.settings.legalEntity.pkpNo')}
                </dd>
              </div>
              {d.pricesIncludePpn ? (
                <div className="col-span-full">
                  <dt className="text-caption text-ink-soft">{t('admin.stock.gr.pricesIncludePpn')}</dt>
                  <dd className="text-body-sm">{t('admin.stock.gr.pricesIncludePpnHelp')}</dd>
                </div>
              ) : null}
              <div>
                <dt className="text-caption text-ink-soft">{t('admin.stock.gr.note')}</dt>
                <dd>{d.note ?? dash}</dd>
              </div>
            </dl>

            <div className="overflow-x-auto rounded-control border border-line">
              <table className="w-full whitespace-nowrap text-left text-body-sm">
                <thead className="border-b border-line bg-surface-sunken text-caption text-ink-soft">
                  <tr>
                    <th className="p-2">{t('admin.stock.colItem')}</th>
                    <th className="p-2">{t('admin.stock.gr.colUnit')}</th>
                    <th className="p-2 text-right">{t('admin.stock.gr.colQty')}</th>
                    <th className="p-2 text-right">{t('admin.stock.gr.colBonus')}</th>
                    <th className="p-2 text-right">{t('admin.stock.gr.priceUnit')}</th>
                    <th className="p-2 text-right">{t('admin.stock.gr.colGross')}</th>
                    <th className="p-2 text-right">{t('admin.stock.gr.colDiscount')}</th>
                    <th className="p-2 text-right">{t('admin.stock.gr.colNet')}</th>
                    <th className="p-2 text-center">{t('admin.stock.gr.colTaxable')}</th>
                    {canViewCost ? <th className="p-2 text-right">{t('admin.stock.gr.colCost')}</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {d.lines.map((l) => {
                    // A line typed by gross has no stored unit price; show the derived one, as the form does.
                    const unitCost =
                      l.unitCost ??
                      grLinePricePair({
                        priceMode: 'TOTAL',
                        qty: l.qty,
                        unitCost: null,
                        lineValue: l.lineValue,
                      }).unitCost
                    return (
                      <tr key={l.id} className="border-b border-line last:border-b-0">
                        <td className="p-2">{`${l.skuCode} — ${l.productName}`}</td>
                        <td className="p-2">{l.uomCode}</td>
                        <td className="p-2 text-right font-mono tabular-nums">{formatQtyText(l.qty, locale)}</td>
                        <td className="p-2 text-right font-mono tabular-nums">{formatQtyText(l.qtyBonus, locale)}</td>
                        <td className="p-2 text-right font-mono tabular-nums">
                          {unitCost !== null ? fmt(unitCost) : dash}
                        </td>
                        <td className="p-2 text-right font-mono tabular-nums">{fmt(l.lineValue)}</td>
                        <td className="p-2 text-right font-mono tabular-nums">
                          {fmt(l.lineDiscount)}
                          {l.discountType === 'PERCENT' && l.discountPct !== null ? (
                            <span className="block text-caption text-ink-soft">{`${formatQtyText(l.discountPct, locale)}%`}</span>
                          ) : null}
                        </td>
                        <td className="p-2 text-right font-mono tabular-nums">{fmt(l.lineNet)}</td>
                        <td className="p-2 text-center">
                          {l.taxable ? t('admin.stock.gr.taxableYes') : t('admin.stock.gr.taxableNo')}
                        </td>
                        {canViewCost ? (
                          <td className="p-2 text-right font-mono tabular-nums">
                            {l.costValue !== null ? fmt(l.costValue) : dash}
                          </td>
                        ) : null}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {d.charges.length > 0 ? (
              <div className="flex flex-col gap-1 rounded-control border border-line p-3">
                <span className="text-caption font-medium text-ink-soft">{t('admin.stock.gr.charges')}</span>
                {d.charges.map((c) => (
                  <div key={c.lineNo} className="flex justify-between">
                    <span>{c.label}</span>
                    <span className="font-mono tabular-nums">{fmt(c.amount)}</span>
                  </div>
                ))}
              </div>
            ) : null}

            <dl className="flex flex-col gap-1 rounded-control border border-line bg-surface-sunken/50 p-3">
              <div className="flex justify-between">
                <dt>{t('admin.stock.gr.sumGross')}</dt>
                <dd className="font-mono tabular-nums">{fmt(d.grossTotal)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>{t('admin.stock.gr.sumDiscount')}</dt>
                <dd className="font-mono tabular-nums">{fmt(d.lineDiscountTotal + d.docDiscountAmount)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>{t('admin.stock.gr.sumCharges')}</dt>
                <dd className="font-mono tabular-nums">{fmt(d.chargesTotal)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>{t('admin.stock.gr.sumPpn')}</dt>
                <dd className="font-mono tabular-nums">{fmt(d.ppnAmount)}</dd>
              </div>
              <div className="flex justify-between font-semibold">
                <dt>{t('admin.stock.gr.sumInvoice')}</dt>
                <dd className="font-mono tabular-nums">{fmt(d.invoiceTotal)}</dd>
              </div>
              {canViewCost && d.totalValue !== null ? (
                <div className="flex justify-between border-t border-line pt-1">
                  <dt>{t('admin.stock.colValue')}</dt>
                  <dd className="font-mono tabular-nums">{fmt(d.totalValue)}</dd>
                </div>
              ) : null}
            </dl>
          </div>
        ) : null}
      </SidePanel>

      <Dialog
        open={editOpen}
        onOpenChange={setEditOpen}
        title={t('admin.stock.gr.correctHeaderTitle')}
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="md" onClick={() => setEditOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" size="md" loading={correctMut.isPending} onClick={() => correctMut.mutate()}>
              {t('common.save')}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label={t('admin.stock.gr.supplier')} htmlFor="gr-corr-sup">
            <Select
              id="gr-corr-sup"
              options={suppliers.filter((s) => s.active).map((s) => ({ value: s.id, label: s.name }))}
              value={supplierId}
              onValueChange={setSupplierId}
            />
          </Field>
          <Checkbox
            id="gr-corr-no-inv"
            label={t('admin.stock.gr.noInvoice')}
            checked={noInvoice}
            onCheckedChange={setNoInvoice}
          />
          {noInvoice ? (
            <Field label={t('admin.stock.gr.noInvoiceReason')} htmlFor="gr-corr-reason">
              <Input
                id="gr-corr-reason"
                maxLength={200}
                value={noInvoiceReason}
                onChange={(e) => setNoInvoiceReason(e.target.value)}
              />
            </Field>
          ) : (
            <Field label={t('admin.stock.gr.invoiceNo')} htmlFor="gr-corr-ref">
              <Input
                id="gr-corr-ref"
                maxLength={60}
                value={supplierRef}
                onChange={(e) => setSupplierRef(e.target.value)}
              />
            </Field>
          )}
          <Field label={t('admin.stock.gr.invoiceDate')} htmlFor="gr-corr-date">
            <DateInput id="gr-corr-date" value={supplierInvoiceDate} onChange={setSupplierInvoiceDate} />
          </Field>
          <Field label={t('admin.stock.gr.note')} htmlFor="gr-corr-note">
            <Input id="gr-corr-note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
      </Dialog>
    </>
  )
}
