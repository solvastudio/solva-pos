import { useQuery } from '@tanstack/react-query'
import { useDeferredValue, useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { outletOptionLabel } from '~/components/admin/outlet-option-label'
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
import type { LabelSearch } from '~/lib/filters/catalog'
import { formatMoney, toMoney, type LocaleId } from '~/lib/kernel'
import {
  LABELS_PER_PAGE,
  LABEL_MAX_PER_ROW,
  LABEL_MAX_TOTAL,
  type LabelRowView,
  type ListLabelRowsInput,
} from '~/modules/catalog/shared'
import { outletOptionsQueryOptions } from '~/queries/identity.queries'
import { qk } from '~/queries/keys'
import { LabelFillBar } from './LabelFillBar'
import { LabelFilterBar } from './LabelFilterBar'
import { LabelSheet, type PrintableLabel } from './LabelSheet'

export interface LabelPrintPanelProps {
  tenantSlug: string
  filters: LabelSearch
  onFiltersChange: (patch: Partial<LabelSearch>) => void
}

export function LabelPrintPanel({ tenantSlug, filters, onFiltersChange }: LabelPrintPanelProps) {
  const { t, i18n } = useTranslation()
  const locale: LocaleId =
    i18n.language === 'en' || i18n.language === 'en-US' ? 'en-US' : 'id-ID'
  const fieldId = useId()

  const { data: outlets = [] } = useQuery(outletOptionsQueryOptions(tenantSlug))
  const [selectedOutletId, setSelectedOutletId] = useState('')
  const defaultOutlet = outlets.find((o) => o.isActive !== false) ?? outlets[0]
  const effectiveOutletId = selectedOutletId || defaultOutlet?.id || ''

  const [searchDraft, setSearchDraft] = useState(filters.q ?? '')
  // Keep the box in step with the URL when `?q=` changes from outside (menu link, Back).
  useEffect(() => {
    setSearchDraft(filters.q ?? '')
  }, [filters.q])
  const draftQ = searchDraft.trim() || undefined

  const toFilter = (q: string | undefined): ListLabelRowsInput => ({
    outletId: effectiveOutletId,
    ...(q ? { search: q } : {}),
    ...(filters.categoryId ? { categoryId: filters.categoryId } : {}),
    ...(filters.type !== 'ALL' ? { type: filters.type } : {}),
    ...(filters.sellable !== 'ALL' ? { sellable: filters.sellable } : {}),
  })
  const filter = toFilter(filters.q)

  const { query: list, busy } = useKeepPreviousQuery({
    queryKey: qk.labelRows(tenantSlug, filter),
    queryFn: () => listLabelRowsFn({ data: filter }),
    enabled: Boolean(effectiveOutletId),
  })
  const rows = useMemo(() => list.data ?? [], [list.data])

  const [qtyById, setQtyById] = useState<Record<string, number>>({})
  const [selectionOrder, setSelectionOrder] = useState<string[]>([])
  const [rowCache, setRowCache] = useState<Record<string, LabelRowView>>({})
  // A running fill carries prices of the current outlet, so the outlet is locked meanwhile.
  const [filling, setFilling] = useState(false)

  function clearSelection() {
    setQtyById({})
    setSelectionOrder([])
    setRowCache({})
  }

  function handleQtyChange(row: LabelRowView, rawValue: string) {
    const parsed = Math.max(0, Math.min(LABEL_MAX_PER_ROW, Math.floor(Number(rawValue) || 0)))
    setQtyById((prev) => ({ ...prev, [row.skuUomId]: parsed }))
    setRowCache((prev) => ({ ...prev, [row.skuUomId]: row }))
    if (parsed > 0) {
      setSelectionOrder((prev) => (prev.includes(row.skuUomId) ? prev : [...prev, row.skuUomId]))
    }
  }

  function handleBulkFill(filled: LabelRowView[], perRow: number) {
    setQtyById((prev) => ({
      ...prev,
      ...Object.fromEntries(filled.map((r) => [r.skuUomId, perRow])),
    }))
    setRowCache((prev) => ({
      ...prev,
      ...Object.fromEntries(filled.map((r) => [r.skuUomId, r])),
    }))
    setSelectionOrder((prev) => {
      const seen = new Set(prev)
      return [...prev, ...filled.map((r) => r.skuUomId).filter((id) => !seen.has(id))]
    })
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

  // The sheet can hold 2400 labels; draw it after the keystroke, and hold printing until it catches up.
  const sheetLabels = useDeferredValue(printableLabels)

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
            disabled={filling}
            onValueChange={(nextOutlet) => {
              setSelectedOutletId(nextOutlet)
              clearSelection()
            }}
            options={outlets.map((o) => ({
              value: o.id,
              label: outletOptionLabel(t, `${o.code} — ${o.name}`, o.isActive),
            }))}
          />
        </Field>
      </div>

      <LabelFilterBar
        tenantSlug={tenantSlug}
        filters={filters}
        searchDraft={searchDraft}
        onSearchDraftChange={setSearchDraft}
        onChange={onFiltersChange}
      />

      <LabelFillBar
        filter={toFilter(draftQ)}
        onApplyFilter={() => {
          if (draftQ !== filters.q) onFiltersChange({ q: draftQ })
        }}
        qtyById={qtyById}
        onFill={handleBulkFill}
        onClear={clearSelection}
        onPendingChange={setFilling}
      />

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
          disabled={totalLabels === 0 || exceedsMax || sheetLabels !== printableLabels}
          onClick={() => window.print()}
        >
          {t('admin.labels.printButton')}
        </Button>
      </div>

      {totalLabels > 0 ? <LabelSheet labels={sheetLabels} /> : null}
    </div>
  )
}
