import type { TenantTx } from '~/server/db'
import type { CsvKind, ProductType } from '../../shared'

export interface CatalogExportFilter {
  search?: string
  categoryId?: string
  productType?: ProductType
}

export interface CatalogExportRequest {
  kind: CsvKind
  filter: CatalogExportFilter
  /** Template mode: same rows, fillable cells left empty (BR-CAT-041). */
  template: boolean
}

/** Data shared by every chunk of one export. */
export interface ExportContext {
  tenantId: string
  /** `null` = tenant-wide actor (sees `default_price`). */
  scopedOutletIds: readonly string[] | null
  /** Outlet columns of matrix files, already limited to the actor's scope. */
  outlets: ReadonlyArray<{ id: string; code: string; name: string }>
  categoryPathById: ReadonlyMap<string, string>
  uomCodeById: ReadonlyMap<string, string>
  template: boolean
}

/** Writes the header cells and the rows for one chunk of product ids. */
export interface ExportRowWriter {
  header(ctx: ExportContext): string[]
  rows(tx: TenantTx, ctx: ExportContext, productIds: readonly string[]): Promise<Array<Array<string | number | null>>>
  /** Which count limits this file: one row per SKU or per SKU-UOM. */
  rowUnit: 'sku' | 'sku_uom'
}
