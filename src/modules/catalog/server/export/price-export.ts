import '@tanstack/react-start/server-only'
import { PRICE_CSV_FIXED_COLUMNS } from '../../domain/csv-columns'
import { listActivePriceEntriesBySkuIds } from '../price.repo'
import { listProductsByIds } from '../product.repo'
import { listSkuUomsBySkuIds, type SkuUomRow } from '../sku-uom.repo'
import { listSkusByProductIds, type SkuRow } from '../variant.repo'
import type { ExportRowWriter } from './types'

const NON_DEFAULT_FIXED_COLUMNS = PRICE_CSV_FIXED_COLUMNS.filter((c) => c !== 'default_price')

export const priceRowWriter: ExportRowWriter = {
  rowUnit: 'sku_uom',
  header: (ctx) => [
    ...(ctx.scopedOutletIds === null ? PRICE_CSV_FIXED_COLUMNS : NON_DEFAULT_FIXED_COLUMNS),
    ...ctx.outlets.map((o) => o.name),
  ],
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

    const priceByKey = new Map<string, number>()
    if (!ctx.template && skuIds.length > 0) {
      const prices = await listActivePriceEntriesBySkuIds(tx, ctx.tenantId, skuIds)
      for (const p of prices) {
        priceByKey.set(`${p.skuId}:${p.uomId}:${p.outletId ?? 'NULL'}`, p.price)
      }
    }

    const includeDefault = ctx.scopedOutletIds === null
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
          const row: Array<string | number | null> = [
            skuRow.skuCode,
            ctx.uomCodeById.get(su.uomId) ?? '',
            prod.name,
            skuRow.variantLabel ?? '',
          ]
          if (includeDefault) {
            row.push(
              ctx.template ? null : (priceByKey.get(`${skuRow.id}:${su.uomId}:NULL`) ?? null),
            )
          }
          for (const outlet of ctx.outlets) {
            row.push(
              ctx.template
                ? null
                : (priceByKey.get(`${skuRow.id}:${su.uomId}:${outlet.id}`) ?? null),
            )
          }
          out.push(row)
        }
      }
    }
    return out
  },
}
