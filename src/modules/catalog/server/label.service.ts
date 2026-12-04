import '@tanstack/react-start/server-only'
import { withTenantReadOnly } from '~/server/db'
import { parseOrThrow } from '~/server/parse-or-throw'
import { LABEL_ROWS_LIMIT, listLabelRowsSchema, type LabelRowView } from '../shared'
import { requireCatalogPermission, type CatalogActor } from './auth'
import { getCurrentPrices, getProductSkuStates } from './catalog-read.repo'
import { listLabelSourceRows } from './label.repo'

export async function listLabelRows(actor: CatalogActor, rawInput: unknown): Promise<LabelRowView[]> {
  const parsed = parseOrThrow(listLabelRowsSchema, rawInput, 'Invalid label filter')
  requireCatalogPermission(actor, { outletId: parsed.outletId })
  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const rows = await listLabelSourceRows(tx, actor.tenantId, {
      search: parsed.search,
      limit: LABEL_ROWS_LIMIT,
    })
    const states = await getProductSkuStates(
      tx,
      rows.map((r) => r.skuId),
    )
    const prices = await getCurrentPrices(tx, {
      outletId: parsed.outletId,
      pairs: rows.map((r) => ({ skuId: r.skuId, uomId: r.uomId })),
      states,
    })
    return rows.map((r) => {
      const res = prices.get(`${r.skuId}:${r.uomId}`)
      return {
        skuUomId: r.skuUomId,
        productName: r.productName,
        variantLabel: r.variantLabel,
        skuCode: r.skuCode,
        uomCode: r.uomCode,
        barcode: r.barcode,
        price: res?.kind === 'PRICE' ? Number(res.price) : null,
      }
    })
  })
}
