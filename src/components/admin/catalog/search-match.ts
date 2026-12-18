import type { ProductSearchMatch } from '~/modules/catalog/shared'

/**
 * Parts of the "Cocok: …" hint (BR-CAT-057): SKU code (hidden when it equals the product code that
 * is already visible), then barcode and unit code when the match came from a barcode.
 */
export function matchHintParts(match: ProductSearchMatch, productCode: string): string[] {
  const parts: string[] = []
  if (match.skuCode.toLowerCase() !== productCode.toLowerCase()) parts.push(match.skuCode)
  if (match.barcode !== null) {
    parts.push(match.barcode)
    if (match.uomCode !== null) parts.push(match.uomCode)
  }
  return parts
}
