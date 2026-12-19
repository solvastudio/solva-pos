import '@tanstack/react-start/server-only'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { cmpQty, normalizeQty, parseQty } from '~/lib/kernel'
import { runtimeIdGenerator as idGen } from '~/lib/runtime-id'
import { getSkuProductTypes } from '~/modules/catalog/public'
import { requireActorPermission, type IdentityAuthActor } from '~/modules/identity/public'
import { withTenant, withTenantReadOnly, type TenantTx } from '~/server/db'
import { ZERO_QTY } from '../domain/costing'
import { auditInventoryEvent } from './audit'
import { productionBom, productionBomItem } from './schema'
import { fail, loadSkuNames } from './stock-doc-common'

export interface ProductionBomInput {
  readonly id?: string
  readonly outputSkuId: string
  readonly stdYieldQty: string
  readonly note?: string | null
  readonly items: readonly { readonly ingredientSkuId: string; readonly qty: string }[]
}

export interface ProductionBomListRow {
  readonly id: string
  readonly outputSkuId: string
  readonly outputSkuCode: string
  readonly outputName: string
  readonly baseUomCode: string
  readonly stdYieldQty: string
  readonly itemCount: number
}

export interface ProductionBomItemView {
  readonly ingredientSkuId: string
  readonly skuCode: string
  readonly productName: string
  readonly baseUomCode: string
  readonly qty: string
}

export interface ProductionBomDetail {
  readonly id: string
  readonly outputSkuId: string
  readonly outputSkuCode: string
  readonly outputName: string
  readonly baseUomCode: string
  readonly stdYieldQty: string
  readonly note: string | null
  readonly items: readonly ProductionBomItemView[]
}

async function assertStockableSkus(tx: TenantTx, tenantId: string, skuIds: readonly string[]): Promise<void> {
  const types = await getSkuProductTypes(tx, tenantId, skuIds)
  for (const id of skuIds) {
    const meta = types.get(id)
    if (!meta || meta.productType === 'MENU_FNB' || !meta.trackStock) {
      fail('admin.stock.err.bomSkuInvalid')
    }
  }
}

function validateInput(input: ProductionBomInput): {
  stdYield: string
  items: Array<{ ingredientSkuId: string; qty: string }>
} {
  const stdYieldQty = parseQty(input.stdYieldQty)
  if (cmpQty(stdYieldQty, ZERO_QTY) <= 0) fail('admin.stock.err.qtyPositive')
  if (input.items.length === 0) fail('admin.stock.err.bomNeedsItem')

  const seen = new Set<string>()
  const items: Array<{ ingredientSkuId: string; qty: string }> = []
  for (const item of input.items) {
    if (item.ingredientSkuId === input.outputSkuId) fail('admin.stock.err.bomIngredientIsOutput')
    if (seen.has(item.ingredientSkuId)) fail('admin.stock.err.bomDuplicateIngredient')
    seen.add(item.ingredientSkuId)
    const qty = parseQty(item.qty)
    if (cmpQty(qty, ZERO_QTY) <= 0) fail('admin.stock.err.qtyPositive')
    items.push({ ingredientSkuId: item.ingredientSkuId, qty: normalizeQty(qty) })
  }
  return { stdYield: normalizeQty(stdYieldQty), items }
}

interface ActiveBomRow {
  id: string
  outputSkuId: string
  stdYieldQty: string
  note: string | null
}

async function loadActiveBom(
  tx: TenantTx,
  tenantId: string,
  id: string,
  forUpdate: boolean,
): Promise<ActiveBomRow> {
  const res = await tx.execute<{ id: string; output_sku_id: string; std_yield_qty: string; note: string | null }>(sql`
    SELECT id, output_sku_id, std_yield_qty::text, note
    FROM production_bom
    WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid AND deleted_at IS NULL
    ${forUpdate ? sql`FOR UPDATE` : sql``}
  `)
  const row = res.rows[0]
  if (!row) fail('admin.stock.err.bomNotFound')
  return {
    id: row.id,
    outputSkuId: row.output_sku_id,
    stdYieldQty: row.std_yield_qty,
    note: row.note,
  }
}

async function snapshotOf(tx: TenantTx, tenantId: string, bomId: string) {
  const header = await loadActiveBom(tx, tenantId, bomId, false)
  const itemRows = await tx.execute<{ ingredient_sku_id: string; qty: string }>(sql`
    SELECT ingredient_sku_id, qty::text
    FROM production_bom_item
    WHERE tenant_id = ${tenantId}::uuid AND bom_id = ${bomId}::uuid
    ORDER BY ingredient_sku_id
  `)
  return {
    outputSkuId: header.outputSkuId,
    stdYieldQty: normalizeQty(parseQty(header.stdYieldQty)),
    note: header.note,
    items: itemRows.rows.map((r) => ({
      ingredientSkuId: r.ingredient_sku_id,
      qty: normalizeQty(parseQty(r.qty)),
    })),
  }
}

export async function saveProductionBom(
  actor: IdentityAuthActor,
  input: ProductionBomInput,
): Promise<{ id: string }> {
  requireActorPermission(actor, 'inventory.manage')
  const v = validateInput(input)
  return withTenant(actor.tenantId, async (tx) => {
    await assertStockableSkus(tx, actor.tenantId, [input.outputSkuId, ...v.items.map((i) => i.ingredientSkuId)])
    const nowIso = new Date().toISOString()
    let before: unknown = null
    let id = input.id
    if (id) {
      const cur = await loadActiveBom(tx, actor.tenantId, id, true)
      if (cur.outputSkuId !== input.outputSkuId) fail('admin.stock.err.bomOutputLocked')
      before = await snapshotOf(tx, actor.tenantId, id)
      await tx
        .update(productionBom)
        .set({ stdYieldQty: v.stdYield, note: input.note?.trim() || null, updatedAt: nowIso, updatedBy: actor.appUserId })
        .where(and(eq(productionBom.tenantId, actor.tenantId), eq(productionBom.id, id)))
      await tx
        .delete(productionBomItem)
        .where(and(eq(productionBomItem.tenantId, actor.tenantId), eq(productionBomItem.bomId, id)))
    } else {
      const dup = await tx
        .select({ id: productionBom.id })
        .from(productionBom)
        .where(
          and(
            eq(productionBom.tenantId, actor.tenantId),
            eq(productionBom.outputSkuId, input.outputSkuId),
            isNull(productionBom.deletedAt),
          ),
        )
      if (dup.length > 0) fail('admin.stock.err.bomExists')
      id = idGen.newId()
      await tx.insert(productionBom).values({
        id,
        tenantId: actor.tenantId,
        outputSkuId: input.outputSkuId,
        stdYieldQty: v.stdYield,
        note: input.note?.trim() || null,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: actor.appUserId,
        updatedBy: actor.appUserId,
      })
    }
    await tx.insert(productionBomItem).values(
      v.items.map((i) => ({
        id: idGen.newId(),
        tenantId: actor.tenantId,
        bomId: id!,
        ingredientSkuId: i.ingredientSkuId,
        qty: i.qty,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: actor.appUserId,
        updatedBy: actor.appUserId,
      })),
    )
    await auditInventoryEvent(tx, {
      action: 'production_bom.changed',
      entityType: 'production_bom',
      entityId: id,
      outletId: null,
      actorUserId: actor.appUserId,
      beforeData: before,
      afterData: await snapshotOf(tx, actor.tenantId, id),
    })
    return { id }
  })
}

export async function deleteProductionBom(
  actor: IdentityAuthActor,
  id: string,
): Promise<{ id: string }> {
  requireActorPermission(actor, 'inventory.manage')
  return withTenant(actor.tenantId, async (tx) => {
    await loadActiveBom(tx, actor.tenantId, id, true)
    const before = await snapshotOf(tx, actor.tenantId, id)
    const nowIso = new Date().toISOString()
    await tx
      .update(productionBom)
      .set({ deletedAt: nowIso, updatedAt: nowIso, updatedBy: actor.appUserId })
      .where(and(eq(productionBom.tenantId, actor.tenantId), eq(productionBom.id, id)))
    await auditInventoryEvent(tx, {
      action: 'production_bom.changed',
      entityType: 'production_bom',
      entityId: id,
      outletId: null,
      actorUserId: actor.appUserId,
      beforeData: before,
      afterData: null,
    })
    return { id }
  })
}

export async function listProductionBoms(
  actor: IdentityAuthActor,
): Promise<ProductionBomListRow[]> {
  requireActorPermission(actor, 'inventory.manage')
  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const res = await tx.execute<{
      id: string
      output_sku_id: string
      output_sku_code: string
      output_name: string
      base_uom_code: string
      std_yield_qty: string
      item_count: number
    }>(sql`
      SELECT
        b.id,
        b.output_sku_id,
        s.sku_code AS output_sku_code,
        p.name AS output_name,
        u.code AS base_uom_code,
        b.std_yield_qty::text,
        (SELECT count(*)::int FROM production_bom_item i WHERE i.tenant_id = b.tenant_id AND i.bom_id = b.id) AS item_count
      FROM production_bom b
      JOIN sku s ON s.tenant_id = b.tenant_id AND s.id = b.output_sku_id
      JOIN product p ON p.tenant_id = s.tenant_id AND p.id = s.product_id
      JOIN uom u ON u.tenant_id = p.tenant_id AND u.id = p.base_uom_id
      WHERE b.tenant_id = ${actor.tenantId}::uuid
        AND b.deleted_at IS NULL
      ORDER BY p.name, s.sku_code
      LIMIT 500
    `)
    return res.rows.map((r) => ({
      id: r.id,
      outputSkuId: r.output_sku_id,
      outputSkuCode: r.output_sku_code,
      outputName: r.output_name,
      baseUomCode: r.base_uom_code,
      stdYieldQty: normalizeQty(parseQty(r.std_yield_qty)),
      itemCount: Number(r.item_count),
    }))
  })
}

export async function getProductionBom(
  actor: IdentityAuthActor,
  id: string,
): Promise<ProductionBomDetail> {
  requireActorPermission(actor, 'inventory.manage')
  return withTenantReadOnly(actor.tenantId, async (tx) => {
    const header = await loadActiveBom(tx, actor.tenantId, id, false)
    const itemRows = await tx.execute<{ ingredient_sku_id: string; qty: string }>(sql`
      SELECT ingredient_sku_id, qty::text
      FROM production_bom_item
      WHERE tenant_id = ${actor.tenantId}::uuid AND bom_id = ${id}::uuid
    `)
    const labels = await loadSkuNames(tx, actor.tenantId, [
      header.outputSkuId,
      ...itemRows.rows.map((r) => r.ingredient_sku_id),
    ])
    const outLabel = labels.get(header.outputSkuId)
    const items: ProductionBomItemView[] = itemRows.rows
      .map((r) => {
        const lbl = labels.get(r.ingredient_sku_id)
        return {
          ingredientSkuId: r.ingredient_sku_id,
          skuCode: lbl?.skuCode ?? '',
          productName: lbl?.productName ?? '',
          baseUomCode: lbl?.baseUomCode ?? '',
          qty: normalizeQty(parseQty(r.qty)),
        }
      })
      .sort((a, b) => a.skuCode.localeCompare(b.skuCode))
    return {
      id: header.id,
      outputSkuId: header.outputSkuId,
      outputSkuCode: outLabel?.skuCode ?? '',
      outputName: outLabel?.productName ?? '',
      baseUomCode: outLabel?.baseUomCode ?? '',
      stdYieldQty: normalizeQty(parseQty(header.stdYieldQty)),
      note: header.note,
      items,
    }
  })
}
