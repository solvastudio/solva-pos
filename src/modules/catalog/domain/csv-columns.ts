/** Catalog CSV files (BR-CAT-036). Headers are English only and never depend on the UI language. */
export const CSV_KINDS = ['catalog', 'uom', 'price', 'availability', 'recipe'] as const
export type CsvKind = (typeof CSV_KINDS)[number]

/** File name stem per kind: `solva-<stem>-<slug>-<YYYYMMDD>.csv` (BR-CAT-041). */
export const CSV_FILE_STEMS: Readonly<Record<CsvKind, string>> = {
  catalog: 'catalog',
  uom: 'uoms',
  price: 'prices',
  availability: 'availability',
  recipe: 'recipes',
}

export const CATALOG_CSV_COLUMNS = [
  'category',
  'product_code',
  'product_name',
  'type',
  'base_uom',
  'sku_code',
  'variant_label',
  'barcode',
  'default_price',
  'taxable',
  'track_stock',
  'open_price',
  'active',
  'sellable',
  'tax_code',
] as const
export type CatalogCsvColumn = (typeof CATALOG_CSV_COLUMNS)[number]

export const UOM_CSV_COLUMNS = [
  'sku_code',
  'uom',
  'factor',
  'is_base',
  'barcode',
  'product_name',
  'variant_label',
] as const
export type UomCsvColumn = (typeof UOM_CSV_COLUMNS)[number]

/** Fixed columns of `prices.csv`; one column per outlet name follows (BR-CAT-039). */
export const PRICE_CSV_FIXED_COLUMNS = [
  'sku_code',
  'uom',
  'product_name',
  'variant_label',
  'default_price',
] as const
export type PriceCsvColumn = (typeof PRICE_CSV_FIXED_COLUMNS)[number]

/** Fixed columns of `availability.csv`; one column per outlet name follows (BR-CAT-040). */
export const AVAILABILITY_CSV_FIXED_COLUMNS = ['sku_code', 'product_name', 'variant_label'] as const
export type AvailabilityCsvColumn = (typeof AVAILABILITY_CSV_FIXED_COLUMNS)[number]

/** Columns of `recipes.csv`: one row per recipe ingredient (BR-CAT-060). The last four are informational. */
export const RECIPE_CSV_COLUMNS = [
  'sku_code',
  'ingredient_sku_code',
  'qty',
  'product_name',
  'variant_label',
  'ingredient_name',
  'uom',
] as const
export type RecipeCsvColumn = (typeof RECIPE_CSV_COLUMNS)[number]

/** Extra columns appended to the downloadable error file (BR-CAT-037 item 9). */
export const ERROR_FILE_EXTRA_COLUMNS = ['error_column', 'error_message'] as const

/** `add` = "Tambah", `update` = "Ubah"; there is no default and no combined mode (BR-CAT-037 item 2). */
export const IMPORT_MODES = ['add', 'update'] as const
export type ImportMode = (typeof IMPORT_MODES)[number]

/** Kinds that offer the import mode choice; price and availability are always update-only. */
export const KINDS_WITH_IMPORT_MODE: readonly CsvKind[] = ['catalog', 'uom', 'recipe']

export const CSV_IMPORT_MAX_DATA_ROWS = 50_000
export const CSV_IMPORT_MAX_CELL_LENGTH = 500
export const CSV_IMPORT_MAX_BYTES = 10 * 1024 * 1024

/** Preview shows a sync-load warning above this many changed rows (BR-CAT-037 item 10). */
export const LARGE_IMPORT_WARNING_THRESHOLD = 1_000
