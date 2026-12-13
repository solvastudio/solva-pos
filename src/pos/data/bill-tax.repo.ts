import { toCategoryTaxMap } from '~/modules/catalog/shared'
import type { SolvaDb } from '../db/solva-db'
import { createBillTaxLookup, type BillTaxLookup } from '../domain/bill-tax'
import { listCategories } from './master.repo'

/** Reads every local product and category once and returns the tax lookup (BR-TAX-013). */
export async function loadBillTaxLookup(db: SolvaDb): Promise<BillTaxLookup> {
  const [products, cats] = await Promise.all([db.product.toArray(), listCategories(db)])
  return createBillTaxLookup(
    products.filter((p) => !p.deleted_at),
    toCategoryTaxMap(cats.map((c) => ({ id: c.id, parentId: c.parent_id, taxCode: c.tax_code ?? null }))),
  )
}
