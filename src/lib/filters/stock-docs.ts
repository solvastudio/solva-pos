import { z } from 'zod'
import { backSearchShape } from '~/lib/admin-nav/back'
import type { StockDocListQuery } from '~/lib/contracts/inventory'
import { dropUnusableRange, reportRangeShape } from './reports'

export const STOCK_DOC_STATUSES = ['DRAFT', 'POSTED', 'CANCELED', 'SENT', 'RECEIVED'] as const
export type StockDocStatus = (typeof STOCK_DOC_STATUSES)[number]

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function cleanText(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined
  const trimmed = val.trim()
  return trimmed.length > 0 && trimmed.length <= 100 ? trimmed : undefined
}

export function cleanUuid(val: unknown): string | undefined {
  return typeof val === 'string' && UUID.test(val) ? val : undefined
}

function cleanPage(val: unknown): number {
  const n = typeof val === 'string' ? Number(val) : typeof val === 'number' ? val : 1
  return Number.isSafeInteger(n) && n >= 1 && n <= 100000 ? n : 1
}

/**
 * Search of every stock document list page. `from`/`to` are both set or both absent (the server then
 * uses its default window). The outlet filter is NOT here: it stays local state (not persisted in URL).
 */
export const stockDocListSearchSchema = z
  .object({
    q: z.preprocess(cleanText, z.string().optional()),
    status: z.preprocess(
      (v) => ((STOCK_DOC_STATUSES as readonly unknown[]).includes(v) ? v : undefined),
      z.enum(STOCK_DOC_STATUSES).optional(),
    ),
    supplierId: z.preprocess(cleanUuid, z.string().optional()),
    ...reportRangeShape,
    page: z.preprocess(cleanPage, z.number().int().min(1)).default(1),
    ...backSearchShape,
  })
  .transform(dropUnusableRange)

export type StockDocListSearch = z.output<typeof stockDocListSearchSchema>

/** Search of detail and edit pages: only the `?back` link. */
export const stockDocBackSearchSchema = z.object(backSearchShape)

/** Search of a "new document" page that can copy an existing one (`?copyFrom=`). */
export const stockDocCopySearchSchema = z.object({
  copyFrom: z.preprocess(cleanUuid, z.string().optional()),
  ...backSearchShape,
})

/** Search of a "new document" page that can prefill from a goods receipt (`?goodsReceiptId=`). */
export const stockDocPrefillSearchSchema = z.object({
  goodsReceiptId: z.preprocess(cleanUuid, z.string().optional()),
  ...backSearchShape,
})

/** Search of a "new document" page that can copy a document or prefill from a goods receipt. */
export const stockDocNewSearchSchema = z.object({
  copyFrom: z.preprocess(cleanUuid, z.string().optional()),
  goodsReceiptId: z.preprocess(cleanUuid, z.string().optional()),
  ...backSearchShape,
})

/** The list filters a member can change; a key that is present (even `undefined`) replaces the old value. */
export interface StockDocSearchPatch {
  q?: string | undefined
  status?: StockDocStatus | undefined
  supplierId?: string | undefined
  from?: string | undefined
  to?: string | undefined
  /** Only the pager sets this; every other change returns to the first page. */
  page?: number
}

/**
 * Next search of a list page after `patch`. Defaults are written as `undefined` so they stay out of the
 * URL; `back` is kept.
 */
export function nextListSearch(prev: StockDocListSearch, patch: StockDocSearchPatch) {
  const merged = { ...prev, ...patch }
  const page = 'page' in patch ? patch.page : undefined
  return {
    q: merged.q || undefined,
    status: merged.status || undefined,
    supplierId: merged.supplierId || undefined,
    from: merged.from || undefined,
    to: merged.to || undefined,
    page: page !== undefined && page > 1 ? page : undefined,
    back: prev.back,
  }
}

/** The server query of a list page: URL search plus the local outlet filter. */
export function stockDocListQueryOf(search: StockDocListSearch, outletId: string): StockDocListQuery {
  return {
    ...(search.q ? { q: search.q } : {}),
    ...(search.status ? { status: search.status } : {}),
    ...(outletId ? { outletId } : {}),
    ...(search.supplierId ? { supplierId: search.supplierId } : {}),
    ...(search.from && search.to ? { dateFrom: search.from, dateTo: search.to } : {}),
    page: search.page,
  }
}

/** True when any filter is set (used to pick the "no match" empty text). */
export function hasActiveStockDocFilters(search: StockDocListSearch, outletId: string): boolean {
  return Boolean(search.q || search.status || search.supplierId || search.from || search.to || outletId)
}
