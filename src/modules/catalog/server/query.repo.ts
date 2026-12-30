import '@tanstack/react-start/server-only'
import { and, count, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm'
import { uuidList, parseSafeBigint, type TenantTx } from '~/server/db'
import type { ProductType } from '../shared'
import { chunkArray } from './chunk'
import { parseCatalogSearch } from '../domain/search-input'
import { product, sku, skuUom } from './schema'
import { recipeItem } from './schema-fnb'
import { productSearchSql, skuUomSearchSql } from './search-condition'

export interface OutletSummary {
  id: string
  code: string
  name: string
  isActive: boolean
}

export interface RawProductSummaryRow {
  total: number
  id: string
  code: string
  name: string
  categoryId: string
  productType: ProductType
  isActive: boolean
  isSellable: boolean
  skuCount: number
  minPrice: number | null
  maxPrice: number | null
  unavailableOutlets: number
}

export interface RawPriceMatrixPair {
  total: number
  productId: string
  productCode: string
  productName: string
  categoryId: string
  isOpenPrice: boolean
  skuId: string
  skuCode: string
  variantLabel: string | null
  uomId: string
  uomCode: string
  uomName: string
  isBase: boolean
}

export interface RawAvailabilityProductPage {
  total: number
  productId: string
  productCode: string
  productName: string
  categoryId: string
  isActive: boolean
}

export async function queryScopedOutlets(
  tx: TenantTx,
  tenantId: string,
  allowedOutletIds: readonly string[] | null,
): Promise<OutletSummary[]> {
  if (allowedOutletIds !== null && allowedOutletIds.length === 0) {
    return []
  }
  const scopeFilter =
    allowedOutletIds === null
      ? sql`TRUE`
      : sql`id = ANY(ARRAY[${uuidList(allowedOutletIds)}])`
  const res = await tx.execute(sql`
    SELECT id, code, name, is_active
    FROM outlet
    WHERE tenant_id = ${tenantId}::uuid
      AND deleted_at IS NULL
      AND ${scopeFilter}
    ORDER BY code ASC, name ASC, id ASC
  `)
  return res.rows.map((r) => {
    const row = r as { id: string; code: string; name: string; is_active: boolean }
    return {
      id: String(row.id),
      code: String(row.code),
      name: String(row.name),
      isActive: Boolean(row.is_active),
    }
  })
}

function buildCategoryFilterSql(col: SQL, categoryIds?: readonly string[] | null): SQL {
  if (!categoryIds || categoryIds.length === 0) {
    return sql`TRUE`
  }
  return sql`${col} = ANY(ARRAY[${uuidList(categoryIds)}])`
}

function buildOutletScopeSql(col: SQL, outletIds: readonly string[]): SQL {
  if (outletIds.length === 0) {
    return sql`FALSE`
  }
  return sql`${col} = ANY(ARRAY[${uuidList(outletIds)}])`
}

export async function queryAdminProductList(
  tx: TenantTx,
  params: {
    tenantId: string
    search?: string
    categoryIds?: readonly string[] | null
    productType?: ProductType
    sellable?: boolean
    /** Column to order by; omitted keeps the catalog order (sort_order, name). */
    sort?: 'name' | 'category' | 'skus'
    dir?: 'asc' | 'desc'
    page: number
    pageSize: number
    scopedOutletIds: readonly string[]
  },
): Promise<{ total: number; rows: RawProductSummaryRow[] }> {
  const offset = (params.page - 1) * params.pageSize
  const searchCond = productSearchSql(params.tenantId, parseCatalogSearch(params.search))
  const catCond = buildCategoryFilterSql(sql`p.category_id`, params.categoryIds)
  const typeCond = params.productType ? sql`p.product_type = ${params.productType}` : sql`TRUE`
  const sellableCond =
    params.sellable === undefined ? sql`TRUE` : sql`p.is_sellable = ${params.sellable}`
  const availOutletCond = buildOutletScopeSql(sql`a.outlet_id`, params.scopedOutletIds)
  const priceOutletCond =
    params.scopedOutletIds.length === 0
      ? sql`pe.outlet_id IS NULL`
      : sql`(pe.outlet_id IS NULL OR ${buildOutletScopeSql(sql`pe.outlet_id`, params.scopedOutletIds)})`

  const dir = sql.raw(params.dir === 'desc' ? 'DESC' : 'ASC')
  const orderBy =
    params.sort === 'name'
      ? sql`name ${dir}, sort_order ASC, id ASC`
      : params.sort === 'category'
        ? sql`sort_category ${dir}, name ASC, id ASC`
        : params.sort === 'skus'
          ? sql`sku_total ${dir}, name ASC, id ASC`
          : sql`sort_order ASC, name ASC, id ASC`
  // The SKU count only feeds the ordering, so it is computed over the filtered set only when needed.
  const skuTotalCol =
    params.sort === 'skus'
      ? sql`(SELECT count(*)::int FROM sku s0
             WHERE s0.tenant_id = p.tenant_id AND s0.product_id = p.id AND s0.deleted_at IS NULL)`
      : sql`0`

  const res = await tx.execute(sql`
    WITH filtered AS (
      SELECT p.id, p.code, p.name, p.category_id, p.product_type, p.is_active, p.is_sellable, p.sort_order,
        COALESCE(cp.name || ' > ' || c.name, c.name, '') AS sort_category,
        ${skuTotalCol} AS sku_total
      FROM product p
      LEFT JOIN category c ON c.tenant_id = p.tenant_id AND c.id = p.category_id
      LEFT JOIN category cp ON cp.tenant_id = c.tenant_id AND cp.id = c.parent_id
      WHERE p.tenant_id = ${params.tenantId}::uuid
        AND p.deleted_at IS NULL
        AND ${searchCond}
        AND ${catCond}
        AND ${typeCond}
        AND ${sellableCond}
    ),
    counted AS (
      SELECT count(*)::int AS total FROM filtered
    ),
    paged AS (
      SELECT id, code, name, category_id, product_type, is_active, is_sellable, sort_order,
        sort_category, sku_total
      FROM filtered
      ORDER BY ${orderBy}
      LIMIT ${params.pageSize}
      OFFSET ${offset}
    ),
    sku_agg AS (
      SELECT s.product_id, count(*)::int AS sku_count
      FROM sku s
      WHERE s.tenant_id = ${params.tenantId}::uuid
        AND s.deleted_at IS NULL
        AND s.product_id IN (SELECT id FROM paged)
      GROUP BY s.product_id
    ),
    price_agg AS (
      SELECT
        s.product_id,
        min(pe.price) AS min_price,
        max(pe.price) AS max_price
      FROM sku s
      JOIN price_entry pe
        ON pe.tenant_id = s.tenant_id
       AND pe.sku_id = s.id
       AND pe.deleted_at IS NULL
      WHERE s.tenant_id = ${params.tenantId}::uuid
        AND s.deleted_at IS NULL
        AND s.product_id IN (SELECT id FROM paged)
        AND ${priceOutletCond}
      GROUP BY s.product_id
    ),
    avail_agg AS (
      SELECT
        a.product_id,
        count(*) FILTER (WHERE a.status = 'UNAVAILABLE')::int AS unavailable_outlets
      FROM item_outlet_availability a
      WHERE a.tenant_id = ${params.tenantId}::uuid
        AND a.deleted_at IS NULL
        AND a.sku_id IS NULL
        AND a.product_id IN (SELECT id FROM paged)
        AND ${availOutletCond}
      GROUP BY a.product_id
    )
    SELECT
      (SELECT total FROM counted) AS total,
      pg.id,
      pg.code,
      pg.name,
      pg.category_id,
      pg.product_type,
      pg.is_active,
      pg.is_sellable,
      COALESCE(sa.sku_count, 0)::int AS sku_count,
      pa.min_price,
      pa.max_price,
      COALESCE(aa.unavailable_outlets, 0)::int AS unavailable_outlets
    FROM paged pg
    LEFT JOIN sku_agg sa ON sa.product_id = pg.id
    LEFT JOIN price_agg pa ON pa.product_id = pg.id
    LEFT JOIN avail_agg aa ON aa.product_id = pg.id
    ORDER BY ${orderBy}
  `)

  if (res.rows.length === 0) {
    // When page is empty but filtered rows might exist (e.g. page > totalPages), read exact total
    const cntRes = await tx.execute(sql`
      SELECT count(*)::int AS total
      FROM product p
      WHERE p.tenant_id = ${params.tenantId}::uuid
        AND p.deleted_at IS NULL
        AND ${searchCond}
        AND ${catCond}
        AND ${typeCond}
        AND ${sellableCond}
    `)
    return {
      total: Number((cntRes.rows[0] as { total?: number } | undefined)?.total ?? 0),
      rows: [],
    }
  }

  const total = Number((res.rows[0] as { total: number }).total)
  const rows: RawProductSummaryRow[] = res.rows.map((r) => {
    const row = r as {
      id: string
      code: string
      name: string
      category_id: string
      product_type: string
      is_active: boolean
      is_sellable: boolean
      sku_count: number
      min_price: number | string | null
      max_price: number | string | null
      unavailable_outlets: number
    }
    return {
      total,
      id: String(row.id),
      code: String(row.code),
      name: String(row.name),
      categoryId: String(row.category_id),
      productType: row.product_type as ProductType,
      isActive: Boolean(row.is_active),
      isSellable: Boolean(row.is_sellable),
      skuCount: Number(row.sku_count),
      minPrice: row.min_price === null ? null : parseSafeBigint(row.min_price),
      maxPrice: row.max_price === null ? null : parseSafeBigint(row.max_price),
      unavailableOutlets: Number(row.unavailable_outlets),
    }
  })

  return { total, rows }
}

export async function queryPriceMatrixPairs(
  tx: TenantTx,
  params: {
    tenantId: string
    search?: string
    categoryIds?: readonly string[] | null
    onlyMissing: boolean
    page: number
    pageSize: number
  },
): Promise<{ total: number; rows: RawPriceMatrixPair[] }> {
  const offset = (params.page - 1) * params.pageSize
  const searchCond = skuUomSearchSql(params.tenantId, parseCatalogSearch(params.search), {
    productName: sql`p.name`,
    productCode: sql`p.code`,
    skuCode: sql`s.sku_code`,
    skuUomId: sql`su.id`,
  })
  const catCond = buildCategoryFilterSql(sql`p.category_id`, params.categoryIds)
  const missingCond = params.onlyMissing
    ? sql`NOT p.is_open_price AND NOT EXISTS (
        SELECT 1 FROM price_entry pe
        WHERE pe.tenant_id = ${params.tenantId}::uuid
          AND pe.sku_id = s.id
          AND pe.uom_id = su.uom_id
          AND pe.outlet_id IS NULL
          AND pe.deleted_at IS NULL
      )`
    : sql`TRUE`

  const res = await tx.execute(sql`
    WITH filtered AS (
      SELECT
        p.id AS product_id,
        p.code AS product_code,
        p.name AS product_name,
        p.category_id,
        p.is_open_price,
        p.sort_order AS prod_sort,
        s.id AS sku_id,
        s.sku_code,
        s.variant_label,
        s.sort_order AS sku_sort,
        u.id AS uom_id,
        u.code AS uom_code,
        u.name AS uom_name,
        su.is_base
      FROM sku s
      JOIN product p
        ON p.tenant_id = s.tenant_id
       AND p.id = s.product_id
       AND p.deleted_at IS NULL
      JOIN sku_uom su
        ON su.tenant_id = s.tenant_id
       AND su.sku_id = s.id
       AND su.deleted_at IS NULL
      JOIN uom u
        ON u.tenant_id = su.tenant_id
       AND u.id = su.uom_id
       AND u.deleted_at IS NULL
      WHERE s.tenant_id = ${params.tenantId}::uuid
        AND s.deleted_at IS NULL
        AND ${searchCond}
        AND ${catCond}
        AND ${missingCond}
    ),
    counted AS (
      SELECT count(*)::int AS total FROM filtered
    )
    SELECT
      (SELECT total FROM counted) AS total,
      product_id,
      product_code,
      product_name,
      category_id,
      is_open_price,
      sku_id,
      sku_code,
      variant_label,
      uom_id,
      uom_code,
      uom_name,
      is_base
    FROM filtered
    ORDER BY prod_sort ASC, product_name ASC, sku_sort ASC, sku_code ASC, is_base DESC, uom_code ASC
    LIMIT ${params.pageSize}
    OFFSET ${offset}
  `)

  if (res.rows.length === 0) {
    return { total: 0, rows: [] }
  }

  const total = Number((res.rows[0] as { total: number }).total)
  const rows: RawPriceMatrixPair[] = res.rows.map((r) => {
    const row = r as {
      product_id: string
      product_code: string
      product_name: string
      category_id: string
      is_open_price: boolean
      sku_id: string
      sku_code: string
      variant_label: string | null
      uom_id: string
      uom_code: string
      uom_name: string
      is_base: boolean
    }
    return {
      total,
      productId: String(row.product_id),
      productCode: String(row.product_code),
      productName: String(row.product_name),
      categoryId: String(row.category_id),
      isOpenPrice: Boolean(row.is_open_price),
      skuId: String(row.sku_id),
      skuCode: String(row.sku_code),
      variantLabel: row.variant_label === null ? null : String(row.variant_label),
      uomId: String(row.uom_id),
      uomCode: String(row.uom_code),
      uomName: String(row.uom_name),
      isBase: Boolean(row.is_base),
    }
  })

  return { total, rows }
}

export async function queryAvailabilityProductPage(
  tx: TenantTx,
  params: {
    tenantId: string
    search?: string
    categoryIds?: readonly string[] | null
    onlyExceptions: boolean
    scopedOutletIds: readonly string[]
    page: number
    pageSize: number
  },
): Promise<{ total: number; rows: RawAvailabilityProductPage[] }> {
  const offset = (params.page - 1) * params.pageSize
  const searchCond = productSearchSql(params.tenantId, parseCatalogSearch(params.search))
  const catCond = buildCategoryFilterSql(sql`p.category_id`, params.categoryIds)
  const availOutletCond = buildOutletScopeSql(sql`a.outlet_id`, params.scopedOutletIds)
  const exceptionCond = params.onlyExceptions
    ? sql`(
        NOT p.is_active
        OR EXISTS (
          SELECT 1 FROM sku s
          WHERE s.tenant_id = p.tenant_id
            AND s.product_id = p.id
            AND s.deleted_at IS NULL
            AND NOT s.is_active
        )
        OR EXISTS (
          SELECT 1 FROM item_outlet_availability a
          WHERE a.tenant_id = p.tenant_id
            AND a.product_id = p.id
            AND a.deleted_at IS NULL
            AND ${availOutletCond}
            AND (a.status = 'UNAVAILABLE' OR a.sku_id IS NOT NULL)
        )
      )`
    : sql`TRUE`

  const res = await tx.execute(sql`
    WITH filtered AS (
      SELECT p.id, p.code, p.name, p.category_id, p.is_active, p.sort_order
      FROM product p
      WHERE p.tenant_id = ${params.tenantId}::uuid
        AND p.deleted_at IS NULL
        AND ${searchCond}
        AND ${catCond}
        AND ${exceptionCond}
    ),
    counted AS (
      SELECT count(*)::int AS total FROM filtered
    )
    SELECT
      (SELECT total FROM counted) AS total,
      id AS product_id,
      code AS product_code,
      name AS product_name,
      category_id,
      is_active
    FROM filtered
    ORDER BY sort_order ASC, name ASC, id ASC
    LIMIT ${params.pageSize}
    OFFSET ${offset}
  `)

  if (res.rows.length === 0) {
    return { total: 0, rows: [] }
  }

  const total = Number((res.rows[0] as { total: number }).total)
  const rows: RawAvailabilityProductPage[] = res.rows.map((r) => {
    const row = r as {
      product_id: string
      product_code: string
      product_name: string
      category_id: string
      is_active: boolean
    }
    return {
      total,
      productId: String(row.product_id),
      productCode: String(row.product_code),
      productName: String(row.product_name),
      categoryId: String(row.category_id),
      isActive: Boolean(row.is_active),
    }
  })

  return { total, rows }
}

/**
 * Product ids matching the admin product table filter (same conditions as queryAdminProductList),
 * including inactive products, plus the exact row count for the requested export unit.
 */
export async function queryExportProductIds(
  tx: TenantTx,
  params: {
    tenantId: string
    rowUnit: 'sku' | 'sku_uom' | 'recipe_item'
    search?: string
    categoryIds?: readonly string[] | null
    productType?: ProductType
    sellable?: 'YES' | 'NO'
  },
): Promise<{ productIds: string[]; rowTotal: number }> {
  const searchCond = productSearchSql(params.tenantId, parseCatalogSearch(params.search))
  const catCond = buildCategoryFilterSql(sql`p.category_id`, params.categoryIds)
  const typeCond = params.productType ? sql`p.product_type = ${params.productType}` : sql`TRUE`
  const sellableCond = params.sellable
    ? sql`p.is_sellable = ${params.sellable === 'YES'}`
    : sql`TRUE`
  const res = await tx.execute(sql`
    SELECT p.id
    FROM product p
    WHERE p.tenant_id = ${params.tenantId}::uuid
      AND p.deleted_at IS NULL
      AND ${searchCond}
      AND ${catCond}
      AND ${typeCond}
      AND ${sellableCond}
    ORDER BY lower(p.code) ASC, p.id ASC
  `)
  const productIds = res.rows.map((r) => String((r as { id: unknown }).id))
  if (productIds.length === 0) {
    return { productIds, rowTotal: 0 }
  }

  // Query by indexed product_id / sku_id chunks so bulk counts never degrade into a nested loop on stale stats.
  if (params.rowUnit === 'sku') {
    let rowTotal = 0
    for (const prodBatch of chunkArray(productIds, 5000)) {
      const [c] = await tx
        .select({ cnt: count() })
        .from(sku)
        .where(
          and(
            eq(sku.tenantId, params.tenantId),
            isNull(sku.deletedAt),
            inArray(sku.productId, prodBatch),
          ),
        )
      rowTotal += Number(c?.cnt ?? 0)
    }
    return { productIds, rowTotal }
  }

  if (params.rowUnit === 'recipe_item') {
    // Only Menu F&B products are exported (BR-CAT-060), so dormant recipes of retail products are not counted.
    let rowTotal = 0
    for (const prodBatch of chunkArray(productIds, 5000)) {
      const [c] = await tx
        .select({ cnt: count() })
        .from(recipeItem)
        .innerJoin(
          sku,
          and(
            eq(sku.tenantId, recipeItem.tenantId),
            eq(sku.id, recipeItem.menuSkuId),
            isNull(sku.deletedAt),
          ),
        )
        .innerJoin(
          product,
          and(
            eq(product.tenantId, sku.tenantId),
            eq(product.id, sku.productId),
            eq(product.productType, 'MENU_FNB'),
          ),
        )
        .where(
          and(
            eq(recipeItem.tenantId, params.tenantId),
            isNull(recipeItem.deletedAt),
            inArray(sku.productId, prodBatch),
          ),
        )
      rowTotal += Number(c?.cnt ?? 0)
    }
    return { productIds, rowTotal }
  }

  const skuIds: string[] = []
  for (const prodBatch of chunkArray(productIds, 5000)) {
    const skuRows = await tx
      .select({ id: sku.id })
      .from(sku)
      .where(
        and(
          eq(sku.tenantId, params.tenantId),
          isNull(sku.deletedAt),
          inArray(sku.productId, prodBatch),
        ),
      )
    for (const r of skuRows) skuIds.push(r.id)
  }

  let rowTotal = 0
  for (const skuBatch of chunkArray(skuIds, 5000)) {
    const [c] = await tx
      .select({ cnt: count() })
      .from(skuUom)
      .where(
        and(
          eq(skuUom.tenantId, params.tenantId),
          isNull(skuUom.deletedAt),
          inArray(skuUom.skuId, skuBatch),
        ),
      )
    rowTotal += Number(c?.cnt ?? 0)
  }
  return { productIds, rowTotal }
}
