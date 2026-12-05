import '@tanstack/react-start/server-only'
import { normalizeQty, parseQty } from '~/lib/kernel'
import { UOM_CSV_COLUMNS } from '../../domain/csv-columns'
import { listProductsByIds } from '../product.repo'
import { listBarcodesBySkuUomIds, type SkuUomBarcodeRow } from '../sku-uom-barcode.repo'
import { listSkuUomsBySkuIds, type SkuUomRow } from '../sku-uom.repo'
import { listSkusByProductIds, type SkuRow } from '../variant.repo'
import type { ExportRowWriter } from './types'

export const uomRowWriter: ExportRowWriter = {
  rowUnit: 'sku_uom',
  header: () => [...UOM_CSV_COLUMNS],
  async rows(tx, ctx, productIds) {
    if (productIds.length === 0) return []
    const products = await listProductsByIds(tx, ctx.tenantId, productIds)
    const productById = new Map(products.map((p) => [p.id, p]))

    const skus = await listSkusByProductIds(tx, ctx.tenantId, productIds)
    if (skus.length === 0) return []
    const skusByProductId = new Map<string, SkuRow[]>()
    for (const s of skus) {
      const list = skusByProductId.get(s.productId) ?? []
      list.push(s)
      skusByProductId.set(s.productId, list)
    }

    const skuIds = skus.map((s) => s.id)
    const skuUoms = await listSkuUomsBySkuIds(tx, ctx.tenantId, skuIds)
    const skuUomsBySkuId = new Map<string, SkuUomRow[]>()
    for (const su of skuUoms) {
      const list = skuUomsBySkuId.get(su.skuId) ?? []
      list.push(su)
      skuUomsBySkuId.set(su.skuId, list)
    }

    const barcodeCellBySkuUomId = new Map<string, string>()
    if (!ctx.template && skuUoms.length > 0) {
      const barcodes = await listBarcodesBySkuUomIds(
        tx,
        ctx.tenantId,
        skuUoms.map((su) => su.id),
      )
      const grouped = new Map<string, SkuUomBarcodeRow[]>()
      for (const b of barcodes) {
        const list = grouped.get(b.skuUomId) ?? []
        list.push(b)
        grouped.set(b.skuUomId, list)
      }
      for (const [skuUomId, list] of grouped) {
        const ordered = [...list].sort(
          (a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.sortOrder - b.sortOrder,
        )
        barcodeCellBySkuUomId.set(skuUomId, ordered.map((b) => b.barcode).join('|'))
      }
    }

    const out: Array<Array<string | number | null>> = []
    for (const pid of productIds) {
      const prod = productById.get(pid)
      if (!prod) continue
      const sortedSkus = [...(skusByProductId.get(pid) ?? [])].sort(
        (a, b) =>
          a.sortOrder - b.sortOrder ||
          a.skuCode.localeCompare(b.skuCode) ||
          a.id.localeCompare(b.id),
      )

      for (const skuRow of sortedSkus) {
        const sortedUoms = [...(skuUomsBySkuId.get(skuRow.id) ?? [])].sort((a, b) => {
          if (a.isBase !== b.isBase) return Number(b.isBase) - Number(a.isBase)
          const codeA = ctx.uomCodeById.get(a.uomId) ?? ''
          const codeB = ctx.uomCodeById.get(b.uomId) ?? ''
          return codeA.localeCompare(codeB)
        })

        for (const su of sortedUoms) {
          out.push([
            skuRow.skuCode,
            ctx.uomCodeById.get(su.uomId) ?? '',
            normalizeQty(parseQty(su.conversionFactor)),
            su.isBase ? 'Y' : 'N',
            ctx.template ? '' : (barcodeCellBySkuUomId.get(su.id) ?? ''),
            prod.name,
            skuRow.variantLabel ?? '',
          ])
        }
      }
    }
    return out
  },
}
