/**
 * Outlet names become column headers in the price and availability CSV matrices (BR-TNT-005),
 * so they must not collide with the fixed CSV column names or the error-file columns that
 * matrix imports skip. Keep in sync with the catalog CSV columns.
 */
export const RESERVED_OUTLET_NAMES: readonly string[] = [
  'sku_code',
  'uom',
  'product_name',
  'variant_label',
  'default_price',
  'error_column',
  'error_message',
]

/** Case-insensitive key used for outlet name uniqueness. */
export function outletNameKey(name: string): string {
  return name.trim().toLowerCase()
}

/**
 * Compares the way CSV headers are matched (spaces and dashes become `_`), so "Product Name"
 * or "default-price" are reserved too. Mirrors the catalog CSV header normalization.
 */
export function isReservedOutletName(name: string): boolean {
  const headerKey = outletNameKey(name)
    .replace(/[\s-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
  return RESERVED_OUTLET_NAMES.includes(headerKey)
}
