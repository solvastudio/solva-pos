import '@tanstack/react-start/server-only'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import type { MasterWriter } from '~/modules/sync/public'
import type { TenantTx } from '~/server/db'
import { resolveCategoryTax, toCategoryTaxMap } from '../domain/effective-tax'
import { chunkArray } from './chunk'
import { category, product } from './schema'

export interface CategoryRow {
  id: string
  parentId: string | null
  name: string
  sortOrder: number
  taxCode: 'PPN' | 'PB1' | 'EXEMPT' | null
  version: number
  deletedAt: string | null
  createdAt: string
  updatedAt: string
}

const categorySelect = {
  id: category.id,
  parentId: category.parentId,
  name: category.name,
  sortOrder: category.sortOrder,
  taxCode: category.taxCode,
  version: category.version,
  deletedAt: category.deletedAt,
  createdAt: category.createdAt,
  updatedAt: category.updatedAt,
}

function toCategoryRow(
  row: Omit<CategoryRow, 'taxCode'> & { taxCode: string | null },
): CategoryRow {
  return {
    ...row,
    taxCode: row.taxCode as CategoryRow['taxCode'],
  }
}

/** Active categories whose own and inherited tax are both unset; blocks activating PPN_PB1 (BR-TAX-016). */
export function findCategoriesWithoutEffectiveTax(rows: readonly CategoryRow[]): CategoryRow[] {
  const byId = toCategoryTaxMap(rows)
  return rows.filter((r) => resolveCategoryTax(r.id, byId) === 'UNRESOLVED')
}

/** Names (with the parent path) of active categories whose effective tax is unset (BR-TAX-016). */
export async function listUntaxedCategoryNames(tx: TenantTx, tenantId: string): Promise<string[]> {
  const rows = await listCategories(tx, tenantId)
  const byId = new Map(rows.map((r) => [r.id, r]))
  return findCategoriesWithoutEffectiveTax(rows).map((r) => {
    const parent = r.parentId ? byId.get(r.parentId) : null
    return parent ? `${parent.name} > ${r.name}` : r.name
  })
}

export async function findCategoryById(
  tx: TenantTx,
  tenantId: string,
  id: string,
): Promise<CategoryRow | null> {
  const rows = await tx
    .select(categorySelect)
    .from(category)
    .where(and(eq(category.tenantId, tenantId), eq(category.id, id), isNull(category.deletedAt)))
    .limit(1)
  return rows[0] ? toCategoryRow(rows[0]) : null
}

export async function listCategories(tx: TenantTx, tenantId: string): Promise<CategoryRow[]> {
  const rows = await tx
    .select(categorySelect)
    .from(category)
    .where(and(eq(category.tenantId, tenantId), isNull(category.deletedAt)))
    .orderBy(asc(category.sortOrder), asc(category.name), asc(category.id))
  return rows.map(toCategoryRow)
}

export async function hasActiveChildCategories(
  tx: TenantTx,
  tenantId: string,
  categoryId: string,
): Promise<boolean> {
  const rows = await tx
    .select({ id: category.id })
    .from(category)
    .where(
      and(
        eq(category.tenantId, tenantId),
        eq(category.parentId, categoryId),
        isNull(category.deletedAt),
      ),
    )
    .limit(1)
  return rows.length > 0
}

export async function hasActiveProductsInCategory(
  tx: TenantTx,
  tenantId: string,
  categoryId: string,
): Promise<boolean> {
  const rows = await tx
    .select({ id: product.id })
    .from(product)
    .where(
      and(
        eq(product.tenantId, tenantId),
        eq(product.categoryId, categoryId),
        isNull(product.deletedAt),
      ),
    )
    .limit(1)
  return rows.length > 0
}

export async function insertCategoryRow(
  tx: TenantTx,
  w: MasterWriter,
  params: {
    id: string
    parentId: string | null
    name: string
    sortOrder: number
    taxCode: CategoryRow['taxCode']
    nowIso: string
  },
): Promise<CategoryRow> {
  const rows = await tx
    .insert(category)
    .values({
      id: params.id,
      tenantId: w.tenantId,
      version: w.version,
      createdAt: params.nowIso,
      updatedAt: params.nowIso,
      createdBy: w.actorUserId,
      updatedBy: w.actorUserId,
      deletedAt: null,
      parentId: params.parentId,
      name: params.name,
      sortOrder: params.sortOrder,
      taxCode: params.taxCode,
    })
    .returning(categorySelect)
  return toCategoryRow(rows[0]!)
}

export async function updateCategoryRow(
  tx: TenantTx,
  w: MasterWriter,
  params: {
    id: string
    parentId?: string | null
    name?: string
    sortOrder?: number
    taxCode?: CategoryRow['taxCode']
    nowIso: string
  },
): Promise<CategoryRow | null> {
  const rows = await tx
    .update(category)
    .set({
      ...(params.parentId !== undefined ? { parentId: params.parentId } : {}),
      ...(params.name !== undefined ? { name: params.name } : {}),
      ...(params.sortOrder !== undefined ? { sortOrder: params.sortOrder } : {}),
      ...(params.taxCode !== undefined ? { taxCode: params.taxCode } : {}),
      version: w.version,
      updatedAt: params.nowIso,
      updatedBy: w.actorUserId,
    })
    .where(and(eq(category.tenantId, w.tenantId), eq(category.id, params.id), isNull(category.deletedAt)))
    .returning(categorySelect)
  return rows[0] ? toCategoryRow(rows[0]) : null
}

export async function tombstoneCategoryRow(
  tx: TenantTx,
  w: MasterWriter,
  id: string,
  nowIso: string,
): Promise<boolean> {
  const rows = await tx
    .update(category)
    .set({
      deletedAt: nowIso,
      version: w.version,
      updatedAt: nowIso,
      updatedBy: w.actorUserId,
    })
    .where(and(eq(category.tenantId, w.tenantId), eq(category.id, id), isNull(category.deletedAt)))
    .returning({ id: category.id })
  return rows.length > 0
}

export async function upsertCategoryBatch(
  tx: TenantTx,
  w: MasterWriter,
  items: ReadonlyArray<{
    id: string
    parentId: string | null
    name: string
    sortOrder: number
    nowIso: string
  }>,
): Promise<void> {
  for (const batch of chunkArray(items)) {
    await tx
      .insert(category)
      .values(
        batch.map((p) => ({
          id: p.id,
          tenantId: w.tenantId,
          version: w.version,
          createdAt: p.nowIso,
          updatedAt: p.nowIso,
          createdBy: w.actorUserId,
          updatedBy: w.actorUserId,
          deletedAt: null,
          parentId: p.parentId,
          name: p.name,
          sortOrder: p.sortOrder,
        })),
      )
      .onConflictDoUpdate({
        target: [category.tenantId, category.id],
        set: {
          parentId: sql`excluded.parent_id`,
          name: sql`excluded.name`,
          sortOrder: sql`excluded.sort_order`,
          deletedAt: null,
          version: w.version,
          updatedAt: sql`excluded.updated_at`,
          updatedBy: w.actorUserId,
        },
      })
  }
}
