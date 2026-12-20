import { useQuery } from '@tanstack/react-query'
import { useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BusyRegion } from '~/components/admin/BusyRegion'
import { useKeepPreviousQuery } from '~/hooks/use-keep-previous-query'
import {
  Button,
  Chip,
  DataTable,
  Field,
  Input,
  Select,
  type DataTableColumn,
} from '~/components/ui'
import { listLabelRowsFn } from '~/functions/catalog/catalog-read.fn'
import { formatMoney, toMoney, type LocaleId } from '~/lib/kernel'
import {
  LABELS_PER_PAGE,
  LABEL_MAX_PER_ROW,
  LABEL_MAX_TOTAL,
  type LabelRowView,
} from '~/modules/catalog/shared'
import { outletOptionsQueryOptions } from '~/queries/identity.queries'
import { qk } from '~/queries/keys'
import { LabelSheet, type PrintableLabel } from './LabelSheet'

export interface LabelPrintPanelProps {
  tenantSlug: string
}

export function LabelPrintPanel({ tenantSlug }: LabelPrintPanelProps) {
  const { t, i18n } = useTranslation()
  const locale: LocaleId =
    i18n.language === 'en' || i18n.language === 'en-US' ? 'en-US' : 'id-ID'
  const fieldId = useId()

  const { data: outlets = [] } = useQuery(outletOptionsQueryOptions(tenantSlug))
  const [selectedOutletId, setSelectedOutletId] = useState('')
  const effectiveOutletId = selectedOutletId || outlets[0]?.id || ''

  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchInput.trim()), 300)
    return () => clearTimeout(timer)
  }, [searchInput])

  const filter = {
    outletId: effectiveOutletId,
    ...(debouncedSearch ? { search: debouncedSearch } : {}),
  }

  const { query: list, busy } = useKeepPreviousQuery({
    queryKey: qk.labelRows(tenantSlug, filter),
    queryFn: () => listLabelRowsFn({ data: filter }),
    enabled: Boolean(effectiveOutletId),
  })
  const rows = useMemo(() => list.data ?? [], [list.data])

  const [qtyById, setQtyById] = useState<Record<string, number>>({})
  const [selectionOrder, setSelectionOrder] = useState<string[]>([])
  const [rowCache, setRowCache] = useState<Record<string, LabelRowView>>({})

  function handleQtyChange(row: LabelRowView, rawValue: string) {
    const parsed = Math.max(0, Math.min(LABEL_MAX_PER_ROW, Math.floor(Number(rawValue) || 0)))
    setQtyById((prev) => ({ ...prev, [row.skuUomId]: parsed }))
    setRowCache((prev) => ({ ...prev, [row.skuUomId]: row }))
    if (parsed > 0) {
      setSelectionOrder((prev) => (prev.includes(row.skuUomId) ? prev : [...prev, row.skuUomId]))
    }
  }

  const { printableLabels, totalLabels } = useMemo(() => {
    const latestById = new Map<string, LabelRowView>(Object.entries(rowCache))
    for (const r of rows) {
      latestById.set(r.skuUomId, r)
    }
    const list: PrintableLabel[] = []
    let total = 0
    for (const id of selectionOrder) {
      const count = qtyById[id] ?? 0
      if (count <= 0) continue
      const row = latestById.get(id)
      if (!row || !row.barcode) continue
      total += count
      const name = `${row.productName}${row.variantLabel ? ` ${row.variantLabel}` : ''} (${row.uomCode})`
      const price = row.price !== null ? formatMoney(toMoney(row.price), locale) : null
      for (let n = 1; n <= count; n += 1) {
        list.push({
          key: `${id}-${n}`,
          name,
          price,
          barcode: row.barcode,
        })
      }
    }
    return { printableLabels: list, totalLabels: total }
  }, [locale, qtyById, rowCache, rows, selectionOrder])

  const columns: DataTableColumn<LabelRowView>[] = [
    {
      id: 'product',
      header: t('admin.labels.colProduct'),
      stickyFirst: true,
      cell: (r) =>
        r.variantLabel ? `${r.productName} — ${r.variantLabel}` : r.productName,
    },
    {
      id: 'uom',
      header: t('admin.labels.colUom'),
      cell: (r) => r.uomCode,
    },
    {
      id: 'price',
      header: t('admin.labels.colPrice'),
      align: 'right',
      numeric: true,
      cell: (r) =>
        r.price !== null ? (
          formatMoney(toMoney(r.price), locale)
        ) : (
          <Chip status="needs_attention" label={t('admin.labels.noPrice')} size="sm" />
        ),
    },
    {
      id: 'barcode',
      header: t('admin.labels.colBarcode'),
      cell: (r) =>
        r.barcode ? (
          <span className="font-mono">{r.barcode}</span>
        ) : (
          <span className="text-ink-soft">{t('admin.labels.noBarcode')}</span>
        ),
    },
    {
      id: 'qty',
      header: t('admin.labels.colQty'),
      align: 'right',
      numeric: true,
      cell: (r) => (
        <Input
          type="number"
          min={0}
          max={LABEL_MAX_PER_ROW}
          disabled={busy || r.barcode === null}
          aria-label={`${t('admin.labels.colQty')} ${r.skuCode} ${r.uomCode}`}
          value={String(qtyById[r.skuUomId] ?? 0)}
          onChange={(e) => handleQtyChange(r, e.target.value)}
        />
      ),
    },
  ]

  const totalPages = Math.ceil(totalLabels / LABELS_PER_PAGE)
  const exceedsMax = totalLabels > LABEL_MAX_TOTAL

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:max-w-2xl">
        <Field label={t('admin.labels.outletLabel')} htmlFor={`${fieldId}-outlet`}>
          <Select
            id={`${fieldId}-outlet`}
            value={effectiveOutletId}
            onValueChange={(nextOutlet) => {
              setSelectedOutletId(nextOutlet)
              setQtyById({})
              setSelectionOrder([])
              setRowCache({})
            }}
            options={outlets.map((o) => ({ value: o.id, label: `${o.code} — ${o.name}` }))}
          />
        </Field>
        <Field label={t('admin.labels.searchLabel')} htmlFor={`${fieldId}-search`}>
          <Input
            id={`${fieldId}-search`}
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </Field>
      </div>

      <BusyRegion busy={busy}>
        <DataTable
          caption={t('admin.labels.title')}
          columns={columns}
          rows={rows}
          getRowKey={(r) => r.skuUomId}
          loading={list.isLoading}
          pageSize={rows.length > 0 ? rows.length : 50}
          emptyTitle={t('admin.labels.empty')}
          mobileTitle={(r) =>
            r.variantLabel ? `${r.productName} — ${r.variantLabel}` : r.productName
          }
        />
      </BusyRegion>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-surface p-4">
        <div className="flex flex-col gap-1">
          <p className="text-body font-medium text-ink">
            {t('admin.labels.total', { count: totalLabels, pages: totalPages })}
          </p>
          {exceedsMax ? (
            <p role="alert" className="text-body text-danger-ink">
              {t('admin.labels.tooMany', { max: LABEL_MAX_TOTAL })}
            </p>
          ) : null}
        </div>
        <Button
          type="button"
          disabled={totalLabels === 0 || exceedsMax}
          onClick={() => window.print()}
        >
          {t('admin.labels.printButton')}
        </Button>
      </div>

      {totalLabels > 0 ? <LabelSheet labels={printableLabels} /> : null}
    </div>
  )
}
