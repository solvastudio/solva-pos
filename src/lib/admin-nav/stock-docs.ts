import type { PermissionCode } from '~/modules/identity/shared'
import { canAccess, type AdminAccessId, type AdminNavId, type AdminPath } from './access'

/** The sidebar menu a document type belongs to; the page tabs only switch inside one section. */
export type StockDocSectionId = 'purchasing' | 'control' | 'production'

/**
 * The kinds of stock document (and the supplier list) under `/admin/stock/documents`, in tab order.
 * `dated` is true when the list page filters by a date range.
 */
export const STOCK_DOC_TYPES = [
  { id: 'receipts', section: 'purchasing', dated: true, access: 'stockReceipts', labelKey: 'admin.stock.tabReceipts' },
  { id: 'gr-adjustments', section: 'purchasing', dated: true, access: 'stockGrAdjustments', labelKey: 'admin.stock.tabGrAdjustments' },
  { id: 'purchase-returns', section: 'purchasing', dated: true, access: 'stockPurchaseReturns', labelKey: 'admin.stock.tabPurchaseReturns' },
  { id: 'suppliers', section: 'purchasing', dated: false, access: 'stockSuppliers', labelKey: 'admin.stock.tabSuppliers' },
  { id: 'stock-adjustments', section: 'control', dated: true, access: 'stockAdjustments', labelKey: 'admin.stock.tabStockAdjustments' },
  { id: 'transfers', section: 'control', dated: true, access: 'stockTransfers', labelKey: 'admin.stock.tabTransfers' },
  { id: 'stocktakes', section: 'control', dated: true, access: 'stockStocktakes', labelKey: 'admin.stock.tabStocktakes' },
  { id: 'production-orders', section: 'production', dated: true, access: 'stockProductionOrders', labelKey: 'admin.stock.tabProductionOrders' },
  { id: 'production-boms', section: 'production', dated: false, access: 'stockProductionBoms', labelKey: 'admin.stock.tabProductionBoms' },
] as const satisfies ReadonlyArray<{
  id: string
  section: StockDocSectionId
  dated: boolean
  access: AdminAccessId
  labelKey: string
}>

/** The sidebar item of each section. */
export const STOCK_SECTION_NAV_IDS = {
  purchasing: 'stockPurchasing',
  control: 'stockControl',
  production: 'stockProduction',
} as const satisfies Record<StockDocSectionId, AdminNavId>

export type StockDocTypeId = (typeof STOCK_DOC_TYPES)[number]['id']
export type StockDocType = (typeof STOCK_DOC_TYPES)[number]

/** Path of the list page of a document type, below the tenant slug. */
export function stockDocListPath(id: StockDocTypeId): AdminPath {
  return `/admin/stock/documents/${id}`
}

/** The document types the caller may open, in display order. */
export function visibleStockDocTypes(permissions: readonly PermissionCode[]): StockDocType[] {
  return STOCK_DOC_TYPES.filter((type) => canAccess(type.access, permissions))
}

/** The first document type the caller may open, or `null` when there is none. */
export function firstStockDocType(permissions: readonly PermissionCode[]): StockDocType | null {
  return visibleStockDocTypes(permissions)[0] ?? null
}

export type StockDocPage = 'list' | 'new' | 'detail' | 'edit'

export interface ParsedStockDocPath {
  readonly type: StockDocTypeId
  readonly page: StockDocPage
  /** Document id for `detail` and `edit`, otherwise `null`. */
  readonly id: string | null
}

/**
 * Reads a pathname such as `/acme/admin/stock/documents/receipts/<id>/edit`.
 * Returns `null` for any other path (the layout itself, unknown types, extra segments).
 */
export function parseStockDocPath(pathname: string, slug: string): ParsedStockDocPath | null {
  const prefix = `/${slug}/admin/stock/documents/`
  if (!pathname.startsWith(prefix)) return null
  const parts = pathname.slice(prefix.length).replace(/\/+$/, '').split('/')
  const type = STOCK_DOC_TYPES.find((t) => t.id === parts[0])
  if (!type) return null
  if (parts.length === 1) return { type: type.id, page: 'list', id: null }
  if (parts.length === 2) {
    return parts[1] === 'new'
      ? { type: type.id, page: 'new', id: null }
      : { type: type.id, page: 'detail', id: parts[1]! }
  }
  if (parts.length === 3 && parts[2] === 'edit') return { type: type.id, page: 'edit', id: parts[1]! }
  return null
}

export function stockDocNewPath(id: StockDocTypeId): AdminPath {
  return `/admin/stock/documents/${id}/new`
}

export function stockDocDetailPath(id: StockDocTypeId, docId: string): AdminPath {
  return `/admin/stock/documents/${id}/${docId}`
}

export function stockDocEditPath(id: StockDocTypeId, docId: string): AdminPath {
  return `/admin/stock/documents/${id}/${docId}/edit`
}
