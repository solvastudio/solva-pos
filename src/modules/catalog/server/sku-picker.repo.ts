import '@tanstack/react-start/server-only'
import { sql, type SQL } from 'drizzle-orm'
import { normalizeQty, parseQty } from '~/lib/kernel'
import { uuidList, type TenantTx } from '~/server/db'
import {
  parseSkuPickerSearch,
  SKU_PICKER_BY_IDS_MAX,
  SKU_PICKER_MAX_OFFSET,
  SKU_PICKER_PAGE_SIZE,
  type SkuPickerKind,
  type SkuPickerSearch,
} from '../domain/sku-picker-search'
import type { ProductType, SkuPickerOption, SkuPickerPage, SkuPickerUom } from '../shared'

export interface SkuPickerSearchParams {
  kind: SkuPickerKind
  /** Raw text of the search box; null or empty lists the first page A-Z. */
  search?: string | null
  /** Rows to skip; a multiple of SKU_PICKER_PAGE_SIZE. */
  offset?: number
  /** INGREDIENT only: the menu SKU whose recipe is being edited (it cannot be its own ingredient). */
  excludeMenuSkuId?: string
}

type PickerRow = {
  sku_id: string
  sku_code: string
  variant_label: string | null
  product_id: string
  product_name: string
  product_type: ProductType
  track_stock: boolean
  taxable: boolean
  base_uom_id: string
  base_uom_code: string
  has_dormant_recipe: boolean
}

type UomRow = {
  sku_id: string
  uom_id: string
  uom_code: string
  factor: string
  is_base: boolean
}

const SELECT_ROWS = sql`
  SELECT s.id AS sku_id, s.sku_code, s.variant_label,
         p.id AS product_id, p.name AS product_name, p.product_type, p.track_stock, p.taxable,
         p.base_uom_id, u.code AS base_uom_code,
         EXISTS (
           SELECT 1 FROM recipe_item r
           WHERE r.tenant_id = s.tenant_id AND r.menu_sku_id = s.id AND r.deleted_at IS NULL
         ) AS has_dormant_recipe
  FROM sku s
  JOIN product p ON p.tenant_id = s.tenant_id AND p.id = s.product_id
  JOIN uom u ON u.tenant_id = p.tenant_id AND u.id = p.base_uom_id`

/** Active SKU of an active product, both not deleted. */
function activeConditions(tenantId: string): SQL[] {
  return [
    sql`s.tenant_id = ${tenantId}::uuid`,
    sql`s.deleted_at IS NULL`,
    sql`s.is_active`,
    sql`p.deleted_at IS NULL`,
    sql`p.is_active`,
  ]
}

function kindCondition(params: SkuPickerSearchParams): SQL {
  if (params.kind === 'STOCK') return sql`p.product_type <> 'MENU_FNB'`
  if (params.kind === 'MENU') return sql`p.product_type = 'MENU_FNB'`
  // INGREDIENT: a retail SKU, or a menu SKU that has no active recipe of its own (single-level recipe).
  const base = sql`(p.product_type = 'RETAIL' OR NOT EXISTS (
    SELECT 1 FROM recipe_item r
    WHERE r.tenant_id = s.tenant_id AND r.menu_sku_id = s.id AND r.deleted_at IS NULL
  ))`
  return params.excludeMenuSkuId ? sql`${base} AND s.id <> ${params.excludeMenuSkuId}::uuid` : base
}

/** Every word must match name, product code, SKU code or variant label; the barcode owner always matches. */
function searchCondition(term: SkuPickerSearch, ownerSkuId: string | null): SQL | null {
  if (term.tokenPatterns.length === 0) return null
  const words = term.tokenPatterns.map(
    (like) =>
      sql`(p.name ILIKE ${like} OR p.code ILIKE ${like} OR s.sku_code ILIKE ${like} OR s.variant_label ILIKE ${like})`,
  )
  const allWords = sql`(${sql.join(words, sql` AND `)})`
  return ownerSkuId ? sql`(${allWords} OR s.id = ${ownerSkuId}::uuid)` : allWords
}

/** SKU that owns the active barcode whose key equals `key`, or null. A barcode is unique per tenant. */
async function findBarcodeOwnerSkuId(tx: TenantTx, tenantId: string, key: string): Promise<string | null> {
  const res = await tx.execute<{ sku_id: string }>(sql`
    SELECT su.sku_id
    FROM sku_uom_barcode b
    JOIN sku_uom su ON su.tenant_id = b.tenant_id AND su.id = b.sku_uom_id AND su.deleted_at IS NULL
    JOIN sku s ON s.tenant_id = su.tenant_id AND s.id = su.sku_id AND s.deleted_at IS NULL
    WHERE b.tenant_id = ${tenantId}::uuid AND b.barcode_key = ${key} AND b.deleted_at IS NULL
    LIMIT 1`)
  return res.rows[0]?.sku_id ?? null
}

async function attachUoms(tx: TenantTx, tenantId: string, rows: readonly PickerRow[]): Promise<SkuPickerOption[]> {
  const bySku = new Map<string, SkuPickerUom[]>()
  if (rows.length > 0) {
    const res = await tx.execute<UomRow>(sql`
      SELECT su.sku_id, su.uom_id, u.code AS uom_code, su.conversion_factor::text AS factor, su.is_base
      FROM sku_uom su
      JOIN uom u ON u.tenant_id = su.tenant_id AND u.id = su.uom_id
      WHERE su.tenant_id = ${tenantId}::uuid
        AND su.deleted_at IS NULL
        AND su.sku_id = ANY(ARRAY[${uuidList(rows.map((r) => r.sku_id))}])
      ORDER BY su.is_base DESC, u.code`)
    for (const u of res.rows) {
      const list = bySku.get(u.sku_id) ?? []
      list.push({
        uomId: u.uom_id,
        uomCode: u.uom_code,
        factor: normalizeQty(parseQty(u.factor)),
        isBase: u.is_base,
      })
      bySku.set(u.sku_id, list)
    }
  }
  return rows.map((r) => ({
    skuId: r.sku_id,
    skuCode: r.sku_code,
    variantLabel: r.variant_label,
    productId: r.product_id,
    productName: r.product_name,
    productType: r.product_type,
    trackStock: r.track_stock,
    taxable: r.taxable,
    baseUomId: r.base_uom_id,
    baseUomCode: r.base_uom_code,
    // Defensive fallback: a SKU always has a base unit row; keep the picker usable if one is missing.
    uoms: bySku.get(r.sku_id) ?? [
      { uomId: r.base_uom_id, uomCode: r.base_uom_code, factor: '1', isBase: true },
    ],
    hasDormantRecipe: r.has_dormant_recipe,
  }))
}

/**
 * One page of picker rows (BR-CAT-058). Fetches one extra row to learn whether another page exists.
 * shortcut: offset paging and an ILIKE scan of the tenant's SKUs; fine up to the 5.000 SKU product limit,
 * add an index only if the 10.000 SKU benchmark exceeds 500 ms. Right after a bulk CSV import, before Postgres
 * autoanalyze refreshes the statistics (about a minute), the first pages can take a few seconds; the app role
 * cannot run ANALYZE itself, so this is accepted.
 */
export async function searchSkuPickerRows(
  tx: TenantTx,
  tenantId: string,
  params: SkuPickerSearchParams,
): Promise<SkuPickerPage> {
  const term = parseSkuPickerSearch(params.search)
  const ownerSkuId = term.barcodeKey === null ? null : await findBarcodeOwnerSkuId(tx, tenantId, term.barcodeKey)

  const conditions = [...activeConditions(tenantId), kindCondition(params)]
  const textCondition = searchCondition(term, ownerSkuId)
  if (textCondition) conditions.push(textCondition)

  const orderBy =
    term.text === ''
      ? sql`lower(p.name), s.sku_code, s.id`
      : sql`(CASE WHEN lower(s.sku_code) = ${term.exactCode}${
          ownerSkuId ? sql` OR s.id = ${ownerSkuId}::uuid` : sql``
        } THEN 0 ELSE 1 END), lower(p.name), s.sku_code, s.id`

  const offset = Number.isInteger(params.offset) ? Math.min(Math.max(params.offset as number, 0), SKU_PICKER_MAX_OFFSET) : 0
  const res = await tx.execute<PickerRow>(sql`
    ${SELECT_ROWS}
    WHERE ${sql.join(conditions, sql` AND `)}
    ORDER BY ${orderBy}
    LIMIT ${SKU_PICKER_PAGE_SIZE + 1} OFFSET ${offset}`)

  const hasMore = res.rows.length > SKU_PICKER_PAGE_SIZE
  const items = await attachUoms(tx, tenantId, res.rows.slice(0, SKU_PICKER_PAGE_SIZE))
  const exactSkuId = ownerSkuId !== null && items.some((i) => i.skuId === ownerSkuId) ? ownerSkuId : null
  return { items, hasMore, exactSkuId }
}

/**
 * Picker rows for SKU ids already known to a form. Inactive or deleted SKUs are simply absent from
 * the result; callers fall back to what the saved document stored. Ignores the picker kind.
 */
export async function getSkuPickerOptionsByIds(
  tx: TenantTx,
  tenantId: string,
  skuIds: readonly string[],
): Promise<SkuPickerOption[]> {
  const ids = [...new Set(skuIds)].slice(0, SKU_PICKER_BY_IDS_MAX)
  if (ids.length === 0) return []
  const conditions = [...activeConditions(tenantId), sql`s.id = ANY(ARRAY[${uuidList(ids)}])`]
  const res = await tx.execute<PickerRow>(sql`
    ${SELECT_ROWS}
    WHERE ${sql.join(conditions, sql` AND `)}
    ORDER BY lower(p.name), s.sku_code, s.id`)
  return attachUoms(tx, tenantId, res.rows)
}
