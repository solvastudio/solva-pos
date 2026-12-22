import '@tanstack/react-start/server-only'
import { withTenantReadOnly, type TenantTx } from '~/server/db'
import { parseOrThrow } from '~/server/parse-or-throw'
import {
  LABEL_MAX_TOTAL,
  LABEL_ROWS_LIMIT,
  listLabelRowsSchema,
  type LabelRowView,
  type ListLabelRowsInput,
  type PrintableLabelRows,
} from '../shared'
import { requireCatalogPermission, type CatalogActor } from './auth'
import { getCurrentPrices, getProductSkuStates } from './catalog-read.repo'
import { listCategories } from './category.repo'
import { listLabelSourceRows, type LabelSourceRow } from './label.repo'
import { buildCategoryPathHelpers } from './query.service'

async function findSourceRows(
  tx: TenantTx,
  tenantId: string,
  input: ListLabelRowsInput,
  paging: { limit: number; withBarcodeOnly?: boolean },
): Promise<LabelSourceRow[]> {
  // The category filter includes its subcategories, like the product list.
  const categoryIds = input.categoryId
    ? buildCategoryPathHelpers(await listCategories(tx, tenantId)).subtreeIds(input.categoryId)
    : null
  return listLabelSourceRows(tx, tenantId, {
    search: input.search,
    categoryIds,
    productType: input.type,
    sellable: input.sellable === undefined ? undefined : input.sellable === 'YES',
    ...paging,
  })
}

async function toLabelViews(
  tx: TenantTx,
  outletId: string,
  rows: readonly LabelSourceRow[],
): Promise<LabelRowView[]> {
  const states = await getProductSkuStates(
    tx,
    rows.map((r) => r.skuId),
  )
  const prices = await getCurrentPrices(tx, {
    outletId,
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
}

export async function listLabelRows(actor: CatalogActor, rawInput: unknown): Promise<LabelRowView[]> {
  const parsed = parseOrThrow(listLabelRowsSchema, rawInput, 'Invalid label filter')
  requireCatalogPermission(actor, { outletId: parsed.outletId })
  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const rows = await findSourceRows(tx, actor.tenantId, parsed, { limit: LABEL_ROWS_LIMIT })
    return toLabelViews(tx, parsed.outletId, rows)
  })
}

/** Every matching row that can be printed, for filling quantities in one go (BR-CAT-063). */
export async function listPrintableLabelRows(
  actor: CatalogActor,
  rawInput: unknown,
): Promise<PrintableLabelRows> {
  const parsed = parseOrThrow(listLabelRowsSchema, rawInput, 'Invalid label filter')
  requireCatalogPermission(actor, { outletId: parsed.outletId })
  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const rows = await findSourceRows(tx, actor.tenantId, parsed, {
      limit: LABEL_MAX_TOTAL,
      withBarcodeOnly: true,
    })
    const total = rows[0]?.total ?? 0
    if (total > LABEL_MAX_TOTAL) return { total, rows: [] }
    return { total, rows: await toLabelViews(tx, parsed.outletId, rows) }
  })
}
