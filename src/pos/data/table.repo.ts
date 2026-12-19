import type { SolvaDb } from '../db/solva-db'
import type { FnbTableRecord, ModifierGroupRecord, ModifierRecord } from '../db/types'
import { groupBy } from '~/lib/group-by'

export interface ProductModifierGroupWithOptions {
  readonly group: ModifierGroupRecord
  readonly options: readonly ModifierRecord[]
}

export async function listActiveTables(db: SolvaDb, outletId: string): Promise<FnbTableRecord[]> {
  const rows = await db.fnb_table.toArray()
  return rows
    .filter((r) => !r.deleted_at && r.is_active && r.outlet_id === outletId)
    .sort((a, b) => a.sort_order - b.sort_order || a.code.localeCompare(b.code))
}

export async function getTableById(db: SolvaDb, tableId: string): Promise<FnbTableRecord | null> {
  const row = await db.fnb_table.get(tableId)
  return row && !row.deleted_at ? row : null
}

/**
 * Loads active modifier groups & options linked to a product sorted by `sort_order`.
 * Returns [] when the product is not an F&B menu (BR-CAT-043).
 * Groups without any active option are left out.
 * Options blocked at this outlet are left out, except the ids in keepModifierIds (options already on a bill item).
 */
export async function listProductModifierGroupsWithOptions(
  db: SolvaDb,
  productId: string,
  opts: { readonly keepModifierIds?: ReadonlySet<string> } = {},
): Promise<ProductModifierGroupWithOptions[]> {
  // Modifiers apply to F&B menus only; links kept on a RETAIL product are dormant (BR-CAT-043).
  const product = await db.product.get(productId)
  if (!product || product.product_type !== 'MENU_FNB') return []

  const links = await db.modifier_group_product.where('product_id').equals(productId).toArray()
  const activeLinks = links.filter((l) => !l.deleted_at).sort((a, b) => a.sort_order - b.sort_order)
  if (activeLinks.length === 0) return []

  const groupIds = activeLinks.map((l) => l.modifier_group_id)
  const blockedModifierIds = new Set(
    (await db.modifier_outlet_block.toArray())
      .filter((b) => !b.deleted_at)
      .map((b) => b.modifier_id),
  )
  const [groups, allMods] = await Promise.all([
    db.modifier_group.bulkGet(groupIds),
    db.modifier.where('modifier_group_id').anyOf(groupIds).toArray(),
  ])

  const groupMap = new Map<string, ModifierGroupRecord>()
  for (const g of groups) {
    if (g && !g.deleted_at && g.is_active) groupMap.set(g.id, g)
  }

  const keep = opts.keepModifierIds
  const activeMods = allMods.filter(
    (m) =>
      !m.deleted_at &&
      m.is_active &&
      // An option blocked at this outlet is hidden unless the bill item already carries it (BR-FNB-019).
      (!blockedModifierIds.has(m.id) || keep?.has(m.id) === true),
  )
  const modsByGroup = groupBy(activeMods, (m) => m.modifier_group_id)

  const out: ProductModifierGroupWithOptions[] = []
  for (const link of activeLinks) {
    const group = groupMap.get(link.modifier_group_id)
    if (!group) continue
    const options = (modsByGroup.get(group.id) ?? []).sort(
      (a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name),
    )
    // A group with no active option offers nothing to choose and must not force a selection (BR-FNB-016).
    if (options.length === 0) continue
    out.push({ group, options })
  }
  return out
}

export async function countPendingBillOutbox(db: SolvaDb, billId: string): Promise<number> {
  const rows = await db.outbox_command.where('dependency_key').equals(`bill:${billId}`).toArray()
  return rows.filter((r) => r.status !== 'ACKED' && r.status !== 'DISMISSED').length
}
