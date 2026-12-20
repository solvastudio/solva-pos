import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useToast, type ChipStatus } from '~/components/ui'
import { addQty, parseQty } from '~/lib/kernel'
import { listOutletOptionsFn } from '~/functions/identity/org.fn'
import { listTransferDestinationsFn } from '~/functions/inventory/stock-read.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useTranslate } from '~/hooks/use-translate'
import type { MutationActionResult } from '~/modules/identity/shared'
import type { SkuPickerOption } from '~/modules/catalog/shared'
import { stockSkusByIdsQueryOptions } from '~/queries/stock.queries'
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
export { useFormIssues, type FormIssue } from '~/hooks/use-form-issues'

export function useStockErrorToast(): (err: unknown) => void {
  const { t } = useTranslation()
  const toast = useToast()
  const nav = useStockDocsNav()
  const translate = useTranslate()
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

/** Display label `CODE — Product name` (plus ` (variant)` when the SKU has one) of a SKU in stock forms and panels. */
export function formatSkuLabel(sku: {
  readonly skuCode: string
  readonly productName: string
  readonly variantLabel?: string | null
}): string {
  const base = `${sku.skuCode} — ${sku.productName}`
  return sku.variantLabel ? `${base} (${sku.variantLabel})` : base
}

/** A SKU a stock form knows about: a picked one or one fetched for a line already on the form. */
export type KnownSku = SkuPickerOption

/**
 * The SKUs a stock form works with. Instead of loading every SKU of the tenant, it fetches only the SKUs of
 * the lines on the form (`lineSkuIds`) and remembers the ones the user just picked.
 * - `skus`: every known SKU, for render-time lookups (unit, base unit, taxable).
 * - `loading`: true while the SKUs of the form's lines are still being fetched (derived values such as a
 *   suggested tax amount should wait for it).
 * - `remember`: stores picker results so they need no extra fetch.
 * - `ensure`: returns the known rows of `ids` in that order, fetching unknown ones first; ids of inactive or
 *   missing SKUs are absent from the result. Call it before building a payload or handling a scan.
 */
export function useKnownSkus(lineSkuIds: readonly string[]) {
  const { slug } = useCurrentTenant()
  const queryClient = useQueryClient()
  const [remembered, setRemembered] = useState<ReadonlyMap<string, KnownSku>>(() => new Map())

  const wanted = useMemo(
    () => [...new Set(lineSkuIds.filter((id) => id !== '' && !remembered.has(id)))].sort(),
    [lineSkuIds, remembered],
  )
  const query = useQuery({
    ...stockSkusByIdsQueryOptions(slug, wanted),
    enabled: wanted.length > 0,
    placeholderData: keepPreviousData,
  })

  const skus = useMemo(() => {
    const byId = new Map<string, KnownSku>()
    for (const s of query.data ?? []) byId.set(s.skuId, s)
    for (const s of remembered.values()) byId.set(s.skuId, s)
    return [...byId.values()]
  }, [query.data, remembered])

  const skusRef = useRef(skus)
  useEffect(() => {
    skusRef.current = skus
  }, [skus])

  const remember = useCallback((picked: readonly KnownSku[]) => {
    if (picked.length === 0) return
    setRemembered((prev) => {
      const next = new Map(prev)
      for (const s of picked) next.set(s.skuId, s)
      return next
    })
  }, [])

  const ensure = useCallback(
    async (ids: readonly string[]): Promise<KnownSku[]> => {
      const have = new Map(skusRef.current.map((s) => [s.skuId, s]))
      const missing = [...new Set(ids.filter((id) => id !== '' && !have.has(id)))]
      if (missing.length > 0) {
        const fetched = await queryClient.fetchQuery(stockSkusByIdsQueryOptions(slug, missing))
        for (const s of fetched) have.set(s.skuId, s)
        remember(fetched)
      }
      return ids.flatMap((id) => {
        const s = have.get(id)
        return s ? [s] : []
      })
    },
    [queryClient, slug, remember],
  )

  return { skus, remember, ensure, loading: wanted.length > 0 && query.isFetching }
}

/** Text of a line's chosen item: the known SKU, else the label saved on the draft, else empty. */
export function lineSkuLabel(
  known: ReadonlyMap<string, KnownSku>,
  line: { readonly skuId: string; readonly savedSku?: SavedSku },
): string {
  const sku = known.get(line.skuId)
  if (sku) return formatSkuLabel(sku)
  const saved = line.savedSku
  return saved && saved.skuId === line.skuId ? formatSkuLabel(saved) : ''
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
