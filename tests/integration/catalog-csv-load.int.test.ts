import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import {
  __clearHasTransactionsPortForTests,
  __clearImportPlansForTests,
  commitCatalogImport,
  commitPriceImport,
  openCatalogExport,
  previewCatalogImport,
  previewPriceImport,
} from '~/modules/catalog/public'
import {
  CATALOG_CSV_COLUMNS,
  CSV_IMPORT_MAX_BYTES,
  CSV_IMPORT_MAX_DATA_ROWS,
} from '~/modules/catalog/shared'
import {
  __clearDeviceAuthCacheForTests,
  __clearTenantCacheForTests,
} from '~/modules/identity/public'
import { resetLimitersForTests } from '~/server/auth/rate-limit/limiters'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools } from '~/server/db'
import { collectCsv } from '../helpers/collect-stream'
import { setupCatalogCsvFixture } from './helpers/catalog-csv-fixture'
import { withTestTenant } from './helpers/tenants'

function logTiming(step: string, startMs: number, rows: number): number {
  const ms = Math.round(performance.now() - startMs)
  console.info(JSON.stringify({ step, ms, rows }))
  return ms
}

describe('Catalog CSV 50,000-row load benchmark (NFR-PERF-008)', () => {
  beforeEach(() => {
    resetCompositionForTests()
    composeServer()
    resetLimitersForTests()
    __clearDeviceAuthCacheForTests()
    __clearTenantCacheForTests()
    __clearHasTransactionsPortForTests()
    __clearImportPlansForTests()
  })

  afterAll(async () => {
    __clearHasTransactionsPortForTests()
    __clearImportPlansForTests()
    await closePools()
  })

  it(
    'imports 50k variant SKUs, exports catalog & price, updates 50k prices with 50k audit rows, and rejects 50,001 rows',
    async () => {
      const fx = await setupCatalogCsvFixture('load50k', ['Kuta', 'Ubud', 'Sanur'])

      const lines = [CATALOG_CSV_COLUMNS.join(',')]
      let skuNum = 0
      for (let p = 1; p <= 10_000; p += 1) {
        const pCode = `P${String(p).padStart(5, '0')}`
        for (let v = 1; v <= 5; v += 1) {
          skuNum += 1
          const barcode = `899${String(skuNum).padStart(10, '0')}`
          const price = 10_000 + (v * 500)
          lines.push(
            `Cat, ${pCode},Prod ${p},RETAIL,pcs,${pCode}-V${v},V${v},${barcode},${price},Y,Y,N,Y,Y`.replace(
              'Cat, ',
              'Cat,',
            ),
          )
        }
      }
      const catalogCsv = lines.join('\n')
      expect(Buffer.byteLength(catalogCsv, 'utf8')).toBeLessThanOrEqual(CSV_IMPORT_MAX_BYTES)

      // 1. Catalog preview + commit (50,000 rows)
      const tCatPrev = performance.now()
      const catPrev = await previewCatalogImport(fx.owner, catalogCsv, 'catalog-50k.csv', 'add')
      const catPrevMs = logTiming('catalog.preview', tCatPrev, CSV_IMPORT_MAX_DATA_ROWS)
      expect(catPrev.valid).toBe(true)
      expect(catPrev.summary.sku).toEqual({ create: 50_000, update: 0, unchanged: 0 })

      const tCatComm = performance.now()
      const catComm = await commitCatalogImport(fx.owner, catPrev.token!)
      const catCommMs = logTiming('catalog.commit', tCatComm, CSV_IMPORT_MAX_DATA_ROWS)
      expect(catComm.versionBumped).toBe(true)

      // 2. Catalog export (50,000 rows)
      const tCatExp = performance.now()
      const exportedCat = await collectCsv(
        await openCatalogExport(fx.owner, { kind: 'catalog', filter: {}, template: false }),
      )
      const catExpMs = logTiming('catalog.export', tCatExp, CSV_IMPORT_MAX_DATA_ROWS)
      expect(exportedCat.trim().split('\n')).toHaveLength(CSV_IMPORT_MAX_DATA_ROWS + 1)

      // 3. Price export (50,000 rows)
      const tPriceExp = performance.now()
      const exportedPrices = await collectCsv(
        await openCatalogExport(fx.owner, { kind: 'price', filter: {}, template: false }),
      )
      const priceExpMs = logTiming('price.export', tPriceExp, CSV_IMPORT_MAX_DATA_ROWS)
      const priceLines = exportedPrices.trim().split('\n')
      expect(priceLines).toHaveLength(CSV_IMPORT_MAX_DATA_ROWS + 1)

      // 4. Price matrix update (+100 on Kuta column for all 50,000 rows -> 50,000 audit entries)
      const updatedPriceLines = [priceLines[0]!]
      for (let i = 1; i < priceLines.length; i += 1) {
        const cols = priceLines[i]!.split(',')
        // Columns: sku_code, uom, product_name, variant_label, default_price, Kuta, Ubud, Sanur
        cols[5] = String(Number(cols[4]!) + 100)
        updatedPriceLines.push(cols.join(','))
      }
      const priceCsv = updatedPriceLines.join('\n')
      expect(Buffer.byteLength(priceCsv, 'utf8')).toBeLessThanOrEqual(CSV_IMPORT_MAX_BYTES)

      const tPricePrev = performance.now()
      const pricePrev = await previewPriceImport(fx.owner, priceCsv, 'prices-50k.csv')
      const pricePrevMs = logTiming('price.preview', tPricePrev, CSV_IMPORT_MAX_DATA_ROWS)
      expect(pricePrev.valid).toBe(true)
      expect(pricePrev.summary.price_entry).toEqual({
        create: 50_000,
        update: 0,
        unchanged: 50_000,
      })

      const tPriceComm = performance.now()
      const priceComm = await commitPriceImport(fx.owner, pricePrev.token!)
      const priceCommMs = logTiming('price.commit', tPriceComm, CSV_IMPORT_MAX_DATA_ROWS)
      expect(priceComm.versionBumped).toBe(true)

      const auditStats = await withTestTenant(fx.tenantId, async (tx) => {
        const res = await tx.execute(sql`
          SELECT count(*)::int AS cnt, count(DISTINCT batch_id)::int AS batches
          FROM audit_log
          WHERE tenant_id = ${fx.tenantId}::uuid
            AND channel = 'IMPORT'
            AND action = 'price.changed'
        `)
        return res.rows[0] as { cnt: number; batches: number }
      })
      expect(auditStats).toEqual({ cnt: 50_000, batches: 1 })

      // 5. 50,001 rows rejected with LIMIT_EXCEEDED
      const overLimitCsv = `${catalogCsv}\nCat,P99999,Extra,RETAIL,pcs,P99999,,8999999999999,10000,Y,Y,N,Y`
      await expect(
        previewCatalogImport(fx.owner, overLimitCsv, 'over-limit.csv', 'add'),
      ).rejects.toThrow(/LIMIT_EXCEEDED/)

      // Generous regression guard: <= 3x NFR-PERF-008 targets (60s preview/export, 120s commit)
      expect(catPrevMs).toBeLessThanOrEqual(180_000)
      expect(catCommMs).toBeLessThanOrEqual(360_000)
      expect(catExpMs).toBeLessThanOrEqual(180_000)
      expect(priceExpMs).toBeLessThanOrEqual(180_000)
      expect(pricePrevMs).toBeLessThanOrEqual(180_000)
      expect(priceCommMs).toBeLessThanOrEqual(360_000)
    },
    1_800_000,
  )

  it(
    'imports 5,000 new products with new categories and exports them within the NFR-PERF-008 targets',
    async () => {
      const fx = await setupCatalogCsvFixture('load5k', ['Kuta'])
      const lines = [CATALOG_CSV_COLUMNS.join(',')]
      for (let i = 1; i <= 5_000; i += 1) {
        const code = `R${String(i).padStart(5, '0')}`
        const barcode = `899${String(i).padStart(10, '0')}`
        lines.push(
          `Grup ${i % 10} > Sub ${i % 20},${code},Produk ${i},RETAIL,pcs,${code},,${barcode},${10_000 + i},Y,Y,N,Y,Y,`,
        )
      }

      const tPrev = performance.now()
      const preview = await previewCatalogImport(fx.owner, lines.join('\n'), 'catalog-5k.csv', 'add')
      const prevMs = logTiming('catalog5k.preview', tPrev, 5_000)
      expect(preview.valid).toBe(true)
      expect(preview.summary.sku).toEqual({ create: 5_000, update: 0, unchanged: 0 })

      const tComm = performance.now()
      await commitCatalogImport(fx.owner, preview.token!)
      const commMs = logTiming('catalog5k.commit', tComm, 5_000)

      const tExp = performance.now()
      const exported = await collectCsv(
        await openCatalogExport(fx.owner, { kind: 'catalog', filter: {}, template: false }),
      )
      const expMs = logTiming('catalog5k.export', tExp, 5_000)
      expect(exported.trim().split('\n')).toHaveLength(5_001)

      expect(prevMs).toBeLessThanOrEqual(60_000)
      expect(commMs).toBeLessThanOrEqual(120_000)
      expect(expMs).toBeLessThanOrEqual(60_000)
    },
    600_000,
  )
})
