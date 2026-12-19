import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { getSkuPickerOptionsByIds, searchSkuPickerRows, type SkuPickerSearchParams } from '~/modules/catalog/public'
import { CATALOG_CSV_COLUMNS } from '~/modules/catalog/shared'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools, withTenantReadOnly } from '~/server/db'
import { importCsv, setupCatalogCsvFixture } from './helpers/catalog-csv-fixture'
import { ownerClient, withClient } from './helpers/db'

const FIRST_WORDS = ['Kopi', 'Teh', 'Gula', 'Susu', 'Beras', 'Minyak', 'Tepung', 'Telur', 'Roti', 'Kecap']
const SECOND_WORDS = ['Aren', 'Susu', 'Hitam', 'Manis', 'Murni', 'Premium', 'Organik', 'Instan', 'Bubuk', 'Cair']
const PRODUCTS = 2_000
const VARIANTS = 5 // 2.000 x 5 = 10.000 SKUs
const MAX_MS = 500
const RUNS = 5

describe('SKU picker query benchmark at 10.000 SKUs (BR-CAT-058, target <= 500 ms)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
  })
  afterAll(async () => {
    resetCompositionForTests()
    await closePools()
  })

  it(
    'answers every picker query within the target',
    async () => {
      const fx = await setupCatalogCsvFixture('skupick-bench', ['Kuta'])

      const lines = [CATALOG_CSV_COLUMNS.join(',')]
      let skuNum = 0
      for (let p = 1; p <= PRODUCTS; p += 1) {
        const code = `P${String(p).padStart(5, '0')}`
        const name = `${FIRST_WORDS[p % 10]} ${SECOND_WORDS[Math.floor(p / 10) % 10]} ${p}`
        for (let v = 1; v <= VARIANTS; v += 1) {
          skuNum += 1
          const barcode = `899${String(skuNum).padStart(10, '0')}`
          lines.push(`Umum,${code},${name},RETAIL,pcs,${code}-V${v},V${v},${barcode},${10_000 + v * 500},Y,Y,N,Y,Y`)
        }
      }
      await importCsv(fx.owner, 'catalog', lines.join('\n'))
      // Measure the steady state: right after a bulk import the planner statistics are stale until autoanalyze runs.
      // Only the table owner may ANALYZE, so this runs on the owner connection.
      await withClient(ownerClient, (c) => c.query('ANALYZE sku, product, uom, recipe_item'))

      async function measure(step: string, params: SkuPickerSearchParams) {
        const runs: number[] = []
        let last = await withTenantReadOnly(fx.tenantId, (tx) => searchSkuPickerRows(tx, fx.tenantId, params))
        for (let i = 0; i < RUNS; i += 1) {
          const t0 = performance.now()
          last = await withTenantReadOnly(fx.tenantId, (tx) => searchSkuPickerRows(tx, fx.tenantId, params))
          runs.push(performance.now() - t0)
        }
        const maxMs = Math.round(Math.max(...runs))
        console.info(JSON.stringify({ step, maxMs, items: last.items.length, hasMore: last.hasMore }))
        expect(maxMs, `${step} took ${maxMs} ms`).toBeLessThanOrEqual(MAX_MS)
        return last
      }

      const first = await measure('empty search', { kind: 'STOCK' })
      expect(first.items).toHaveLength(50)
      expect(first.hasMore).toBe(true)

      expect((await measure('one word', { kind: 'STOCK', search: 'kopi' })).items.length).toBeGreaterThan(0)
      expect((await measure('two words', { kind: 'STOCK', search: 'kopi susu' })).items.length).toBeGreaterThan(0)
      expect((await measure('product code', { kind: 'STOCK', search: 'p01234' })).items.length).toBeGreaterThan(0)
      expect((await measure('short text (2 chars)', { kind: 'STOCK', search: 'ko' })).items.length).toBeGreaterThan(0)
      expect((await measure('no match', { kind: 'STOCK', search: 'zzzzqq' })).items).toHaveLength(0)

      const byBarcode = await measure('exact barcode', { kind: 'STOCK', search: '8990000005432' })
      expect(byBarcode.exactSkuId).not.toBeNull()
      expect(byBarcode.items[0]?.skuId).toBe(byBarcode.exactSkuId)

      const deep = await measure('last page', { kind: 'STOCK', offset: 9_950 })
      expect(deep.items).toHaveLength(50)
      expect(deep.hasMore).toBe(false)

      await measure('ingredient kind', { kind: 'INGREDIENT', search: 'gula' })

      const ids = first.items.map((i) => i.skuId)
      const t0 = performance.now()
      const byIds = await withTenantReadOnly(fx.tenantId, (tx) => getSkuPickerOptionsByIds(tx, fx.tenantId, ids))
      const byIdsMs = Math.round(performance.now() - t0)
      console.info(JSON.stringify({ step: 'by ids (50)', maxMs: byIdsMs, items: byIds.length }))
      expect(byIds).toHaveLength(50)
      expect(byIdsMs).toBeLessThanOrEqual(MAX_MS)
    },
    600_000,
  )
})
