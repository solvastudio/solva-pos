import '@tanstack/react-start/server-only'
import type { TenantTx } from '~/server/db'

export interface HasTransactionsPort {
  hasTransactions(productIdOrSkuId: string, tx?: TenantTx): Promise<boolean>
  /** Optional batch form: returns the subset of `ids` (product or SKU ids) that have transactions. */
  hasTransactionsMany?(ids: readonly string[], tx?: TenantTx): Promise<ReadonlySet<string>>
}

const defaultPort: HasTransactionsPort = {
  async hasTransactions() {
    return false
  },
}

let activePort: HasTransactionsPort = defaultPort

export function registerHasTransactionsPort(port: HasTransactionsPort): void {
  activePort = port
}

export function getHasTransactionsPort(): HasTransactionsPort {
  return activePort
}

/** Returns the ids that have transactions; uses the batch port method when available, else loops. */
export async function filterIdsWithTransactions(
  ids: readonly string[],
  tx?: TenantTx,
): Promise<Set<string>> {
  const uniqueIds = [...new Set(ids)]
  if (uniqueIds.length === 0) return new Set()
  const port = getHasTransactionsPort()
  if (port.hasTransactionsMany) {
    return new Set(await port.hasTransactionsMany(uniqueIds, tx))
  }
  const hits = new Set<string>()
  for (const id of uniqueIds) {
    if (await port.hasTransactions(id, tx)) hits.add(id)
  }
  return hits
}

export function __clearHasTransactionsPortForTests(): void {
  activePort = defaultPort
}

export interface SkuStockRow {
  skuId: string
  outletId: string
  qty: string
}

export interface SkuStockReaderPort {
  /** On-hand rows with qty <> 0 for the given SKUs (used for conversion warnings). */
  listNonZeroStock(tx: TenantTx, tenantId: string, skuIds: readonly string[]): Promise<SkuStockRow[]>
}

const defaultStockReader: SkuStockReaderPort = {
  async listNonZeroStock() {
    return []
  },
}

let activeStockReader: SkuStockReaderPort = defaultStockReader

export function registerSkuStockReaderPort(port: SkuStockReaderPort): void {
  activeStockReader = port
}

export function getSkuStockReaderPort(): SkuStockReaderPort {
  return activeStockReader
}

export function __clearSkuStockReaderPortForTests(): void {
  activeStockReader = defaultStockReader
}
