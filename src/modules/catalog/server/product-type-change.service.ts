import '@tanstack/react-start/server-only'
import type { ProductType } from '~/lib/contracts'
import { normalizeQty, parseQty } from '~/lib/kernel'
import { listOutletsRows } from '~/modules/identity/public'
import type { TenantTx } from '~/server/db'
import { chunkArray } from './chunk'
import {
  getOpenBillsBySkuReaderPort,
  getPendingStockDocsReaderPort,
  getSkuStockReaderPort,
} from './ports'
import { listMenuNamesUsingIngredients } from './recipe.repo'

const MAX_LISTED = 5

export interface TypeChangeBlock {
  /** i18n key under admin.catalog.typeChange.* */
  key: string
  params: Record<string, string>
}

/** Pure: builds the capped list message params (BR-CAT-042: count + at most 5 names). */
export function buildBlock(baseKey: string, names: readonly string[]): TypeChangeBlock {
  const shown = names.slice(0, MAX_LISTED)
  const more = names.length - shown.length
  return {
    key: more > 0 ? `${baseKey}More` : baseKey,
    params: { count: String(names.length), items: shown.join(', '), more: String(more) },
  }
}

/**
 * Checks BR-CAT-042 in a fixed order and returns the first failing rule, or null when the change is allowed.
 * Does not check the tenant business type (callers use assertTenantAllowsFnb first).
 */
export async function findTypeChangeBlock(
  tx: TenantTx,
  input: { tenantId: string; skuIds: readonly string[]; from: ProductType; to: ProductType },
): Promise<TypeChangeBlock | null> {
  if (input.from === input.to || input.skuIds.length === 0) return null

  const bills = await getOpenBillsBySkuReaderPort().listOpenBillsWithSkus(tx, input.tenantId, input.skuIds)
  if (bills.length > 0) {
    return buildBlock(
      'admin.catalog.typeChange.openBills',
      bills.map((b) => `${b.tableCode} (${b.billRef})`),
    )
  }

  if (input.from === 'RETAIL' && input.to === 'MENU_FNB') {
    const stock = await getSkuStockReaderPort().listNonZeroStock(tx, input.tenantId, input.skuIds)
    if (stock.length > 0) {
      const outlets = await listOutletsRows(tx, input.tenantId, [...new Set(stock.map((s) => s.outletId))])
      const nameById = new Map(outlets.map((o) => [o.id, o.name]))
      const formatted = stock
        .map((s) => ({
          name: nameById.get(s.outletId) ?? s.outletId,
          label: `${nameById.get(s.outletId) ?? s.outletId} (${normalizeQty(parseQty(s.qty))})`,
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((x) => x.label)
      return buildBlock('admin.catalog.typeChange.stockNotZero', formatted)
    }

    const docs = await getPendingStockDocsReaderPort().listPendingDocsWithSkus(tx, input.tenantId, input.skuIds)
    if (docs.length > 0) {
      return buildBlock(
        'admin.catalog.typeChange.pendingDocs',
        docs.map((d) => d.docNo),
      )
    }
  }

  if (input.to === 'MENU_FNB') {
    const menus = await listMenuNamesUsingIngredients(tx, input.tenantId, input.skuIds)
    if (menus.length > 0) {
      return buildBlock('admin.catalog.typeChange.usedAsIngredient', menus)
    }
  }

  return null
}

export interface PlannedTypeChange {
  skuIds: readonly string[]
  from: ProductType
  to: ProductType
}

/**
 * findTypeChangeBlock for many products at once (CSV import). Every rule asks "does any of these SKUs
 * have X?", so a direction is answered by asking about all its SKUs together. Products are checked
 * one by one only inside a direction that has a block, to find which of them to report.
 */
export async function findTypeChangeBlocks<T extends PlannedTypeChange>(
  tx: TenantTx,
  tenantId: string,
  changes: readonly T[],
): Promise<Array<{ change: T; block: TypeChangeBlock }>> {
  const directionBlocked = new Map<string, boolean>()
  const blocked: Array<{ change: T; block: TypeChangeBlock }> = []
  for (const change of changes) {
    const { from, to } = change
    const direction = `${from}>${to}`
    if (!directionBlocked.has(direction)) {
      const skuIds = changes.filter((c) => c.from === from && c.to === to).flatMap((c) => c.skuIds)
      // In batches: one query cannot take more than 65,535 parameters.
      let found = false
      for (const batch of chunkArray(skuIds)) {
        found = (await findTypeChangeBlock(tx, { tenantId, skuIds: batch, from, to })) !== null
        if (found) break
      }
      directionBlocked.set(direction, found)
    }
    if (!directionBlocked.get(direction)) continue
    const block = await findTypeChangeBlock(tx, { tenantId, skuIds: change.skuIds, from, to })
    if (block) blocked.push({ change, block })
  }
  return blocked
}
