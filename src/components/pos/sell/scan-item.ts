import { BARCODE_MAX_LENGTH, resolveEffectiveTax, type TaxCategoryNode } from '~/modules/catalog/shared'
import type { CartMutationErrorCode, ResolvedCartItem } from '~/pos/domain/cart'
import type { ScanResult } from '~/pos/usecases/catalog/resolve-scan'
import type { SellCatalogItem, SellSkuUomOption } from './types'

export type ScanOutcome =
  | { readonly ok: true; readonly item: ResolvedCartItem }
  | { readonly ok: false; readonly messageKey: string; readonly name?: string }

const SCAN_FAILURE_KEY = {
  UNKNOWN_BARCODE: 'pos.scan.unknownBarcode',
  UNAVAILABLE_AT_OUTLET: 'pos.scan.unavailable',
  NOT_SELLABLE: 'pos.scan.notSellable',
  INACTIVE: 'pos.scan.inactive',
  NO_PRICE: 'pos.scan.noPrice',
} as const

/** Turns a barcode scan result into a cart item, or into the message the cashier sees. */
export function scanToCartItem(
  scan: ScanResult,
  barcode: string,
  catalog: {
    readonly uomOptionsBySku: ReadonlyMap<string, readonly SellSkuUomOption[]>
    readonly catalogItems: readonly SellCatalogItem[]
    readonly categoryTax: ReadonlyMap<string, TaxCategoryNode>
  },
): ScanOutcome {
  if (scan.kind !== 'FOUND') {
    return {
      ok: false,
      messageKey: SCAN_FAILURE_KEY[scan.kind],
      ...('productName' in scan ? { name: scan.productName } : {}),
    }
  }
  const uom = catalog.uomOptionsBySku.get(scan.skuId)?.find((o) => o.uom.id === scan.uomId)
  // Never invent a unit code or factor: the cart line is copied into the sale snapshot.
  if (!uom) return { ok: false, messageKey: 'pos.sell.uomMissing', name: scan.name }
  const product = catalog.catalogItems.find((i) => i.product.id === scan.productId)?.product
  return {
    ok: true,
    item: {
      skuId: scan.skuId,
      productId: scan.productId,
      uomId: scan.uomId,
      skuCode: scan.skuCode,
      ...(barcode.length <= BARCODE_MAX_LENGTH ? { scannedBarcode: barcode } : {}),
      itemName: scan.name,
      variantLabel: scan.variantLabel ?? undefined,
      uomCode: uom.uom.code,
      conversionFactor: scan.conversionFactor,
      taxable: product?.taxable ?? true,
      effectiveTax: product
        ? resolveEffectiveTax(
            { taxable: product.taxable, taxCode: product.tax_code ?? null, categoryId: product.category_id },
            catalog.categoryTax,
          )
        : 'UNRESOLVED',
      productType: scan.productType,
      trackStock: scan.trackStock,
      allowFraction: uom.uom.allow_fraction,
      price: scan.price,
    },
  }
}

export function addItemErrorKey(error: CartMutationErrorCode): string {
  if (error === 'NO_PRICE') return 'pos.scan.noPrice'
  if (error === 'TAX_UNRESOLVED') return 'pos.sell.taxUnresolved'
  return 'pos.cart.qtyErrorInvalid'
}

/** The cart line that arrow keys move to; the selection wraps at both ends. */
export function neighbourLineId(
  lines: readonly { readonly id: string }[],
  selectedId: string | null,
  step: 1 | -1,
): string | null {
  if (lines.length === 0) return null
  const current = lines.findIndex((l) => l.id === selectedId)
  const next =
    step === -1
      ? current <= 0
        ? lines.length - 1
        : current - 1
      : current < 0 || current >= lines.length - 1
        ? 0
        : current + 1
  return lines[next]!.id
}
