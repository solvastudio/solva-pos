import { useMutation, useQuery } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatBrowserDateTime } from '~/components/admin/audit/audit-time'
import { DataTableCmp10 } from '~/components/admin/reports/DataTableCmp10'
import { downloadReportCsvFile } from '~/components/admin/reports/report-download'
import { unwrapAction, useStockErrorToast, useStockInvalidate } from '~/components/admin/stock/stock-shared'
import { Button, FieldError, useToast, type DataTableColumn } from '~/components/ui'
import { listCostFillsFn, listUnknownCostsFn } from '~/functions/inventory/stock-read.fn'
import { importCostFillCsvFn } from '~/functions/inventory/stock-write.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useTranslate } from '~/hooks/use-translate'
import { useLang } from '~/hooks/use-lang'
import { toCsv } from '~/lib/format/csv'
import { formatMoney, formatQtyText, toMoney } from '~/lib/kernel'
import type { CostFillRow, CsvRowError, UnknownCostRow } from '~/modules/inventory/public'
import { CostPriceDialog, type CostPriceTarget } from './CostPriceDialog'

/** Items without a cost price and the history of prices filled in (BR-HPP-019). */
export function CostPriceSection() {
  const { t } = useTranslation()
  const { locale } = useLang()
  const translate = useTranslate()
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const fileRef = useRef<HTMLInputElement>(null)
  const [target, setTarget] = useState<CostPriceTarget | null>(null)
  const [csvErrors, setCsvErrors] = useState<readonly CsvRowError[]>([])

  const unknownQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'unknown-costs'],
    queryFn: () => listUnknownCostsFn(),
  })
  const fillsQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'cost-fills'],
    queryFn: () => listCostFillsFn(),
  })
  const rows = unknownQuery.data ?? []

  const importMut = useMutation({
    mutationFn: async (file: File) => unwrapAction(await importCostFillCsvFn({ data: { csv: await file.text() } })),
    onSuccess: async (res) => {
      setCsvErrors(res.errors)
      toast.show({ tone: 'success', message: t('admin.attention.costs.imported', { count: res.filled }) })
      await invalidate()
    },
    onError: showStockError,
  })

  // One template row per item: the price then applies to every outlet where it is missing.
  const downloadTemplate = () => {
    const bySku = new Map(rows.map((r) => [r.skuId, r]))
    downloadReportCsvFile(
      toCsv(
        [...bySku.values()].map((r) => [r.skuCode, r.baseUomCode, '', '']),
        ['sku', 'satuan', 'harga_modal', 'gratis'],
      ),
      'solva-harga-modal.csv',
    )
  }

  const itemCell = (r: { skuCode: string; productName: string }) => (
    <span>
      <span className="font-mono">{r.skuCode}</span> — {r.productName}
    </span>
  )

  const columns: readonly DataTableColumn<UnknownCostRow>[] = [
    { id: 'item', header: t('admin.stock.colItem'), cell: itemCell },
    { id: 'outlet', header: t('admin.stock.colOutlet'), cell: (r) => r.outletName },
    {
      id: 'qty',
      header: t('admin.stock.colQty'),
      align: 'right',
      numeric: true,
      cell: (r) => `${formatQtyText(r.qty, locale)} ${r.baseUomCode}`,
    },
    {
      id: 'used',
      header: t('admin.attention.costs.colUsed'),
      align: 'right',
      numeric: true,
      cell: (r) => formatQtyText(r.uncostedOutQty, locale),
    },
    {
      id: 'action',
      header: t('admin.attention.costs.colAction'),
      cell: (r) => (
        <Button variant="secondary" size="sm" onClick={() => setTarget({ mode: 'fill', row: r })}>
          {t('admin.attention.costs.fill')}
        </Button>
      ),
    },
  ]

  const fillColumns: readonly DataTableColumn<CostFillRow>[] = [
    { id: 'date', header: t('admin.stock.colDate'), cell: (r) => formatBrowserDateTime(r.filledAt, locale) },
    { id: 'item', header: t('admin.stock.colItem'), cell: itemCell },
    { id: 'outlet', header: t('admin.stock.colOutlet'), cell: (r) => r.outletName },
    {
      id: 'price',
      header: t('admin.attention.costs.colPrice'),
      align: 'right',
      numeric: true,
      cell: (r) => `${formatMoney(toMoney(r.unitCost), locale)} / ${r.baseUomCode}`,
    },
    {
      id: 'action',
      header: t('admin.attention.costs.colAction'),
      cell: (r) => (
        <Button variant="secondary" size="sm" onClick={() => setTarget({ mode: 'correct', fill: r })}>
          {t('admin.attention.costs.correct')}
        </Button>
      ),
    },
  ]

  return (
    <div className="flex flex-col gap-6">
      <p className="text-body-sm text-ink-soft">{t('admin.attention.costs.intro')}</p>

      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="md" onClick={downloadTemplate}>
          {t('admin.stock.csv.template')}
        </Button>
        <Button variant="secondary" size="md" loading={importMut.isPending} onClick={() => fileRef.current?.click()}>
          {t('admin.stock.csv.import')}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,text/csv"
          aria-label={t('admin.stock.csv.import')}
          className="sr-only"
          tabIndex={-1}
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) importMut.mutate(file)
            e.target.value = ''
          }}
        />
      </div>
      {csvErrors.map((e) => (
        <FieldError key={`${e.row}-${e.key}`}>
          {t('admin.stock.csv.rowError', { row: e.row, message: translate(e.key) })}
        </FieldError>
      ))}

      {unknownQuery.isError || fillsQuery.isError ? (
        <p role="alert" className="text-body text-danger-ink">
          {t('admin.stock.loadFailed')}
        </p>
      ) : null}

      <DataTableCmp10
        caption={t('admin.attention.costs.listCaption')}
        columns={columns}
        rows={rows}
        loading={unknownQuery.isPending}
        getRowKey={(r) => `${r.outletId}:${r.skuId}`}
        emptyTitle={t('admin.attention.costs.empty')}
      />

      <DataTableCmp10
        caption={t('admin.attention.costs.historyCaption')}
        columns={fillColumns}
        rows={fillsQuery.data ?? []}
        loading={fillsQuery.isPending}
        getRowKey={(r) => r.fillId}
        emptyTitle={t('admin.attention.costs.historyEmpty')}
      />

      {target ? (
        <CostPriceDialog
          // A new target starts with an empty form.
          key={target.mode === 'fill' ? `${target.row.outletId}:${target.row.skuId}` : target.fill.fillId}
          target={target}
          unknownRows={rows}
          onClose={() => setTarget(null)}
        />
      ) : null}
    </div>
  )
}
