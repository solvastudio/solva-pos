import type { Transaction } from 'dexie'

type ProductTypeSnap = { product_type: 'RETAIL' | 'MENU_FNB'; track_stock: boolean }

/**
 * Fills product type / track_stock snapshots (BR-CAT-044) on local cart drafts and bill items from the
 * local product rows, inside the Dexie upgrade transaction. Rows whose product is unknown locally are
 * left without a snapshot (the server resolves them later). Never deletes anything.
 */
export async function fillTypeSnapshots(tx: Transaction): Promise<void> {
  const products = new Map<string, ProductTypeSnap>()
  await tx.table('product').each((p: { id: string; product_type: string; track_stock: boolean }) => {
    if (p.product_type === 'RETAIL' || p.product_type === 'MENU_FNB') {
      products.set(p.id, { product_type: p.product_type, track_stock: p.track_stock })
    }
  })
  const productBySku = new Map<string, string>()
  await tx.table('sku').each((s: { id: string; product_id: string }) => {
    productBySku.set(s.id, s.product_id)
  })

  const drafts = tx.table('cart_draft')
  await drafts.toCollection().modify((draft: { payload?: unknown }) => {
    const payload = draft.payload as { lines?: Array<Record<string, unknown>> } | undefined
    if (!payload || !Array.isArray(payload.lines)) return
    payload.lines = payload.lines.map((line) => {
      if (line.productType !== undefined || line.lineKind === 'SHARE') return line
      const snap = typeof line.productId === 'string' ? products.get(line.productId) : undefined
      return snap ? { ...line, productType: snap.product_type, trackStock: snap.track_stock } : line
    })
  })

  await tx.table('bill_item').toCollection().modify((item: Record<string, unknown>) => {
    if (item.product_type !== undefined && item.product_type !== null) return
    const productId =
      typeof item.product_id === 'string' ? item.product_id : productBySku.get(item.sku_id as string)
    const snap = productId ? products.get(productId) : undefined
    if (snap) {
      item.product_type = snap.product_type
      item.track_stock = snap.track_stock
    }
  })
}
