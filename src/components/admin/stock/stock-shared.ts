import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useToast, type ChipStatus } from '~/components/ui'
import { addQty, parseQty } from '~/lib/kernel'
import { listOutletOptionsFn } from '~/functions/identity/org.fn'
import { listSkuOptionsFn, listTransferDestinationsFn } from '~/functions/inventory/stock-read.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import type { MutationActionResult } from '~/modules/identity/shared'
import type { SavedSku } from './stock-doc-types'
import { useStockDocsNav } from './stock-docs-context'

/** Error thrown by `unwrapAction` so react-query `onError` receives the server i18n key. */
export class StockActionError extends Error {
  constructor(
    readonly errorKey: string,
    readonly errorParams?: Record<string, string>,
  ) {
    super(errorKey)
  }
}

/** Returns `data` of a successful action or throws `StockActionError` with the validation key. */
export function unwrapAction<T>(res: MutationActionResult<T>): T {
  if (res.ok) return res.data
  throw new StockActionError(res.errorKey, res.errorParams)
}

/** Toast handler for stock mutations: shows the server message when known, else the generic one. */
/** A failing form field and the element to focus for it. */
export interface FormIssue<F extends string> {
  readonly field: F
  readonly focusId: string
}

/**
 * Submit-time validation (DESIGN CMP-28): buttons stay enabled; the first click reveals per-field errors,
 * which then follow the form live, and focuses the first failing field. `guard()` is true when the form may submit.
 */
export function useFormIssues<F extends string>(issues: readonly FormIssue<F>[]) {
  const [shown, setShown] = useState(false)
  return {
    has: (field: F) => shown && issues.some((i) => i.field === field),
    guard: (): boolean => {
      setShown(true)
      const first = issues[0]
      if (first) document.getElementById(first.focusId)?.focus()
      return first === undefined
    },
    reset: () => setShown(false),
  }
}

export function useStockErrorToast(): (err: unknown) => void {
  const { t } = useTranslation()
  const toast = useToast()
  const nav = useStockDocsNav()
  const translate = t as (k: string, p?: Record<string, string>) => string
  return (err: unknown) => {
    if (err instanceof StockActionError && err.errorKey === 'admin.stock.err.blockedByStocktake' && err.errorParams?.docNo && nav) {
      nav.showStocktakeBlock(err.errorParams.docNo)
    }
    toast.show({
      tone: 'danger',
      message: err instanceof StockActionError ? translate(err.errorKey, err.errorParams) : t('admin.stock.actionFailed'),
    })
  }
}

/** Outlet display name; `fallback` is shown when the outlet is not in the list (defaults to the raw id). */
export function formatOutletName(
  outlets: readonly { id: string; code: string; name: string }[],
  id: string,
  fallback = id,
): string {
  const outlet = outlets.find((o) => o.id === id)
  return outlet ? outlet.name || outlet.code : fallback
}

export function todayIso(): string {
  return new Date().toLocaleDateString('en-CA')
}

/** Money input: digits only, converted to an integer rupiah amount. */
export function parseMoneyInput(raw: string): number | null {
  const digits = raw.replace(/[^\d]/g, '')
  if (digits.length === 0) return null
  return Number(digits)
}

export function useStockInvalidate() {
  const queryClient = useQueryClient()
  const { slug } = useCurrentTenant()
  return () => queryClient.invalidateQueries({ queryKey: ['admin', slug, 'stock'] })
}

export function useOutletOptions() {
  const { slug } = useCurrentTenant()
  const query = useQuery({ queryKey: ['admin', slug, 'outlet-options'], queryFn: () => listOutletOptionsFn() })
  return query.data ?? []
}

/** Active outlets with their legal entity; the transfer form keeps only the source's legal entity (BR-TRF-005). */
export function useTransferDestinations() {
  const { slug } = useCurrentTenant()
  const query = useQuery({
    queryKey: ['admin', slug, 'stock', 'transfer-destinations'],
    queryFn: () => listTransferDestinationsFn(),
  })
  return query.data ?? []
}

/** Stock document SKU options; `stockableOnly` drops F&B menu SKUs for GR and transfer (BR-CAT-045). */
export function useSkuOptions(opts: { stockableOnly?: boolean } = {}) {
  const { slug } = useCurrentTenant()
  const query = useQuery({ queryKey: ['admin', slug, 'stock', 'skus'], queryFn: () => listSkuOptionsFn() })
  return useMemo(() => {
    const all = query.data ?? []
    return opts.stockableOnly ? all.filter((s) => s.productType !== 'MENU_FNB') : all
  }, [query.data, opts.stockableOnly])
}

/** Display label `CODE — Product name` of a SKU in stock forms and panels. */
export function formatSkuLabel(sku: { readonly skuCode: string; readonly productName: string }): string {
  return `${sku.skuCode} — ${sku.productName}`
}

/** Item options of a draft line: active SKUs, plus the line's saved SKU when it is no longer active. */
export function skuSelectOptions(
  skus: ReadonlyArray<{ readonly skuId: string; readonly skuCode: string; readonly productName: string }>,
  line: { readonly skuId: string; readonly savedSku?: SavedSku },
): Array<{ value: string; label: string }> {
  const options = skus.map((s) => ({ value: s.skuId, label: formatSkuLabel(s) }))
  const saved = line.savedSku
  if (saved && saved.skuId === line.skuId && !skus.some((s) => s.skuId === saved.skuId)) {
    options.push({ value: saved.skuId, label: formatSkuLabel(saved) })
  }
  return options
}

export interface GrDraftLine {
  skuId: string
  /** Unit chosen by a scan; empty string = the SKU's base unit. */
  uomId: string
  /** Code of `uomId` for display; empty when `uomId` is empty. */
  uomCode: string
  qty: string
  lineValue: string
}

export const EMPTY_GR_LINE: GrDraftLine = { skuId: '', uomId: '', uomCode: '', qty: '', lineValue: '' }

/** True when a scan adds to the current unit; an empty unit id means the base unit picked by hand. */
export function scanMatchesUnit(currentUomId: string, match: { uomId: string; isBase: boolean }): boolean {
  return currentUomId ? currentUomId === match.uomId : match.isBase
}

/** Adds one scanned unit to a typed quantity; null when the typed text is not a valid quantity. */
export function addOneScanQty(current: string): string | null {
  try {
    const base = current.trim() === '' ? parseQty('0') : parseQty(current.trim())
    return addQty(base, parseQty('1'))
  } catch {
    return null
  }
}

/** Maps a stock document lifecycle status to a standard UI `Chip` status. */
export function stockDocStatusChip(status: string): ChipStatus {
  switch (status) {
    case 'POSTED':
    case 'RECEIVED':
      return 'active'
    case 'SENT':
      return 'in_transit'
    case 'CANCELED':
      return 'void'
    default:
      return 'open_price'
  }
}

const STOCK_DOC_STATUSES = ['DRAFT', 'POSTED', 'CANCELED', 'SENT', 'RECEIVED'] as const

/** i18n label for a stock document status; unknown codes fall back to the raw code. */
export function stockDocStatusLabel(t: (key: string) => string, status: string): string {
  return (STOCK_DOC_STATUSES as readonly string[]).includes(status) ? t(`admin.stock.status.${status}`) : status
}

/** Adds `days` to a `YYYY-MM-DD` calendar date (UTC arithmetic, no time zone shift). */
export function addDaysIso(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(y!, m! - 1, d! + days))
  return dt.toISOString().slice(0, 10)
}

export interface StockDocFilterState {
  q: string
  status: string
  outletId: string
  supplierId: string
  dateFrom: string
  dateTo: string
  page: number
}

/** Default list filter: last 30 days including today (browser date), first page (BR-STK-046). */
export function defaultStockDocFilter(today: string = todayIso()): StockDocFilterState {
  return { q: '', status: '', outletId: '', supplierId: '', dateFrom: addDaysIso(today, -29), dateTo: today, page: 1 }
}

/** Converts UI filter state to the server query (empty strings dropped). */
export function toStockDocListQuery(f: StockDocFilterState) {
  return {
    ...(f.q.trim() ? { q: f.q.trim() } : {}),
    ...(f.status ? { status: f.status as 'DRAFT' | 'POSTED' | 'CANCELED' | 'SENT' | 'RECEIVED' } : {}),
    ...(f.outletId ? { outletId: f.outletId } : {}),
    ...(f.supplierId ? { supplierId: f.supplierId } : {}),
    ...(f.dateFrom ? { dateFrom: f.dateFrom } : {}),
    ...(f.dateTo ? { dateTo: f.dateTo } : {}),
    page: f.page,
  }
}

export function isStockDocFilterActive(f: StockDocFilterState, base: StockDocFilterState): boolean {
  return (
    f.q.trim() !== '' ||
    f.status !== '' ||
    f.outletId !== '' ||
    f.supplierId !== '' ||
    f.dateFrom !== base.dateFrom ||
    f.dateTo !== base.dateTo
  )
}
