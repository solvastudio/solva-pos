import '@tanstack/react-start/server-only'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { TenantTx } from '~/server/db'
import { goodsReceipt, goodsReceiptLine, stockBalance, transfer, transferLine } from './schema'

/** Stock rows with a non-zero quantity for the given SKUs, per outlet (callers pass at most 1,000 SKUs). */
export async function listNonZeroStockBySkus(
  tx: TenantTx,
  tenantId: string,
  skuIds: readonly string[],
): Promise<Array<{ skuId: string; outletId: string; qty: string }>> {
  if (skuIds.length === 0) return []
  const rows = await tx
    .select({ skuId: stockBalance.skuId, outletId: stockBalance.outletId, qty: stockBalance.qty })
    .from(stockBalance)
    .where(
      and(
        eq(stockBalance.tenantId, tenantId),
        inArray(stockBalance.skuId, [...skuIds]),
        sql`${stockBalance.qty} <> 0`,
      ),
    )
  return rows.map((r) => ({ skuId: r.skuId, outletId: r.outletId, qty: String(r.qty) }))
}

/** SENT transfers and DRAFT goods receipts that hold one of the SKUs (BR-CAT-042). */
export async function listPendingStockDocsWithSkus(
  tx: TenantTx,
  tenantId: string,
  skuIds: readonly string[],
): Promise<Array<{ kind: 'TRANSFER' | 'GOODS_RECEIPT'; docNo: string }>> {
  if (skuIds.length === 0) return []
  const transfers = await tx
    .selectDistinct({ docNo: transfer.docNo })
    .from(transferLine)
    .innerJoin(transfer, and(eq(transfer.tenantId, transferLine.tenantId), eq(transfer.id, transferLine.transferId)))
    .where(and(eq(transferLine.tenantId, tenantId), inArray(transferLine.skuId, [...skuIds]), eq(transfer.status, 'SENT')))
  const receipts = await tx
    .selectDistinct({ docNo: goodsReceipt.docNo })
    .from(goodsReceiptLine)
    .innerJoin(
      goodsReceipt,
      and(eq(goodsReceipt.tenantId, goodsReceiptLine.tenantId), eq(goodsReceipt.id, goodsReceiptLine.goodsReceiptId)),
    )
    .where(
      and(eq(goodsReceiptLine.tenantId, tenantId), inArray(goodsReceiptLine.skuId, [...skuIds]), eq(goodsReceipt.status, 'DRAFT')),
    )
  return [
    ...transfers.map((r) => ({ kind: 'TRANSFER' as const, docNo: r.docNo })),
    ...receipts.map((r) => ({ kind: 'GOODS_RECEIPT' as const, docNo: r.docNo })),
  ].sort((a, b) => a.docNo.localeCompare(b.docNo))
}
