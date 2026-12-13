import '@tanstack/react-start/server-only'
import { CATALOG_CSV_COLUMNS } from '../../domain/csv-columns'
import { listActivePriceEntriesBySkuIds } from '../price.repo'
import { listProductsByIds } from '../product.repo'
import { listBarcodesBySkuUomIds, type SkuUomBarcodeRow } from '../sku-uom-barcode.repo'
import { listSkuUomsBySkuIds } from '../sku-uom.repo'
import { listSkusByProductIds, type SkuRow } from '../variant.repo'
import type { ExportRowWriter } from './types'

export const catalogRowWriter: ExportRowWriter = {
  rowUnit: 'sku',
  header: () => [...CATALOG_CSV_COLUMNS],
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
    const baseSkuUomBySkuId = new Map(skuUoms.filter((su) => su.isBase).map((su) => [su.skuId, su]))

    const baseBarcodes = await listBarcodesBySkuUomIds(
      tx,
      ctx.tenantId,
      Array.from(baseSkuUomBySkuId.values()).map((su) => su.id),
    )
    const barcodeCellBySkuUomId = new Map<string, string>()
    {
      const grouped = new Map<string, SkuUomBarcodeRow[]>()
      for (const b of baseBarcodes) {
        const arr = grouped.get(b.skuUomId) ?? []
        arr.push(b)
        grouped.set(b.skuUomId, arr)
      }
      for (const [skuUomId, list] of grouped) {
        // Primary first, then display order (BR-CAT-025); re-import keeps the same primary.
        const ordered = [...list].sort(
          (a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.sortOrder - b.sortOrder,
        )
        barcodeCellBySkuUomId.set(skuUomId, ordered.map((b) => b.barcode).join('|'))
      }
    }

    const prices = await listActivePriceEntriesBySkuIds(tx, ctx.tenantId, skuIds)
    const defaultPriceByKey = new Map<string, number>()
    for (const p of prices) {
      if (p.outletId === null) {
        defaultPriceByKey.set(`${p.skuId}:${p.uomId}`, p.price)
      }
    }

    const out: Array<Array<string | number | null>> = []
    for (const pid of productIds) {
      const prod = productById.get(pid)
      if (!prod) continue
      const prodSkus = skusByProductId.get(pid) ?? []
      const sortedSkus = [...prodSkus].sort(
        (a, b) =>
          a.sortOrder - b.sortOrder ||
          a.skuCode.localeCompare(b.skuCode) ||
          a.id.localeCompare(b.id),
      )
      const categoryPath = ctx.categoryPathById.get(prod.categoryId) ?? ''
      const baseUomCode = ctx.uomCodeById.get(prod.baseUomId) ?? ''

      for (const skuRow of sortedSkus) {
        const baseSkuUom = baseSkuUomBySkuId.get(skuRow.id)
        const defPrice = defaultPriceByKey.get(`${skuRow.id}:${prod.baseUomId}`) ?? null
        out.push([
          categoryPath,
          prod.code,
          prod.name,
          prod.productType,
          baseUomCode,
          skuRow.skuCode,
          skuRow.variantLabel ?? '',
          (baseSkuUom ? barcodeCellBySkuUomId.get(baseSkuUom.id) : undefined) ?? '',
          defPrice,
          prod.taxable ? 'Y' : 'N',
          prod.trackStock ? 'Y' : 'N',
          prod.isOpenPrice ? 'Y' : 'N',
          prod.isActive && skuRow.isActive ? 'Y' : 'N',
          prod.isSellable ? 'Y' : 'N',
          prod.taxCode ?? '',
        ])
      }
    }
    return out
  },
}
