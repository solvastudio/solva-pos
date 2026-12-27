import '@tanstack/react-start/server-only'
import type { TenantTx } from '~/server/db'

export interface HasTransactionsPort {
  hasTransactions(productIdOrSkuId: string, tx?: TenantTx): Promise<boolean>
  /** Batch form: returns the subset of `ids` (product or SKU ids) that have transactions. */
  hasTransactionsMany(ids: readonly string[], tx?: TenantTx): Promise<ReadonlySet<string>>
}

const defaultPort: HasTransactionsPort = {
  async hasTransactions() {
    return false
  },
  async hasTransactionsMany() {
    return new Set<string>()
  },
}

let activePort: HasTransactionsPort = defaultPort

export function registerHasTransactionsPort(port: HasTransactionsPort): void {
  activePort = port
}

export function getHasTransactionsPort(): HasTransactionsPort {
  return activePort
}

/** Returns the ids that have transactions. */
export async function filterIdsWithTransactions(
  ids: readonly string[],
  tx?: TenantTx,
): Promise<Set<string>> {
  const uniqueIds = [...new Set(ids)]
  if (uniqueIds.length === 0) return new Set()
  return new Set(await getHasTransactionsPort().hasTransactionsMany(uniqueIds, tx))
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

export interface OpenBillWithSkuRow {
  billId: string
  billRef: string
  tableCode: string
}

export interface OpenBillsBySkuReaderPort {
  /** Server-known OPEN bills holding an ACTIVE item with one of the SKUs (BR-CAT-042). */
  listOpenBillsWithSkus(tx: TenantTx, tenantId: string, skuIds: readonly string[]): Promise<OpenBillWithSkuRow[]>
}

const defaultOpenBillsReader: OpenBillsBySkuReaderPort = {
  async listOpenBillsWithSkus() {
    return []
  },
}

let activeOpenBillsReader: OpenBillsBySkuReaderPort = defaultOpenBillsReader

export function registerOpenBillsBySkuReaderPort(port: OpenBillsBySkuReaderPort): void {
  activeOpenBillsReader = port
}

export function getOpenBillsBySkuReaderPort(): OpenBillsBySkuReaderPort {
  return activeOpenBillsReader
}

export function __clearOpenBillsBySkuReaderPortForTests(): void {
  activeOpenBillsReader = defaultOpenBillsReader
}

export interface PendingStockDocRow {
  kind: 'TRANSFER' | 'GOODS_RECEIPT'
  docNo: string
}

export interface PendingStockDocsReaderPort {
  /** SENT transfers and DRAFT goods receipts holding one of the SKUs (BR-CAT-042). */
  listPendingDocsWithSkus(tx: TenantTx, tenantId: string, skuIds: readonly string[]): Promise<PendingStockDocRow[]>
}

const defaultPendingStockDocsReader: PendingStockDocsReaderPort = {
  async listPendingDocsWithSkus() {
    return []
  },
}

let activePendingStockDocsReader: PendingStockDocsReaderPort = defaultPendingStockDocsReader

export function registerPendingStockDocsReaderPort(port: PendingStockDocsReaderPort): void {
  activePendingStockDocsReader = port
}

export function getPendingStockDocsReaderPort(): PendingStockDocsReaderPort {
  return activePendingStockDocsReader
}

export function __clearPendingStockDocsReaderPortForTests(): void {
  activePendingStockDocsReader = defaultPendingStockDocsReader
}
