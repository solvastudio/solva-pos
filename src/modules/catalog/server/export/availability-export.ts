import '@tanstack/react-start/server-only'
import { AVAILABILITY_CSV_FIXED_COLUMNS } from '../../domain/csv-columns'
import type { AvailabilityStatus } from '../../shared'
import { listAvailabilityByProductIds } from '../availability.repo'
import { effectiveStatus } from '../import/availability-matrix'
import { listProductsByIds } from '../product.repo'
import { listSkusByProductIds, type SkuRow } from '../variant.repo'
import type { ExportRowWriter } from './types'

export const availabilityRowWriter: ExportRowWriter = {
  rowUnit: 'sku',
  header: (ctx) => [...AVAILABILITY_CSV_FIXED_COLUMNS, ...ctx.outlets.map((o) => o.name)],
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

    const productRowByKey = new Map<string, { id: string; status: AvailabilityStatus }>()
    const overrideByKey = new Map<string, { id: string; status: AvailabilityStatus }>()
    if (!ctx.template) {
      const avail = await listAvailabilityByProductIds(tx, ctx.tenantId, productIds)
      for (const a of avail) {
        if (a.skuId === null) {
          productRowByKey.set(`${a.outletId}:${a.productId}`, { id: a.id, status: a.status })
        } else {
          overrideByKey.set(`${a.outletId}:${a.skuId}`, { id: a.id, status: a.status })
        }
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
        const row: Array<string | number | null> = [
          skuRow.skuCode,
          prod.name,
          skuRow.variantLabel ?? '',
        ]
        for (const outlet of ctx.outlets) {
          if (ctx.template) {
            row.push(null)
            continue
          }
          row.push(
            effectiveStatus({
              productActive: prod.isActive,
              skuActive: skuRow.isActive,
              hasVariants: prod.hasVariants,
              productRow: productRowByKey.get(`${outlet.id}:${prod.id}`) ?? null,
              skuOverride: overrideByKey.get(`${outlet.id}:${skuRow.id}`) ?? null,
            }),
          )
        }
        out.push(row)
      }
    }
    return out
  },
}
