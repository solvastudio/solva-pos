import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  __clearImportPlansForTests,
  listProducts,
  listProductVariants,
  updateProduct,
  updateSku,
} from '~/modules/catalog/public'
import { CATALOG_CSV_COLUMNS } from '~/modules/catalog/shared'
import { resetLimitersForTests } from '~/server/auth/rate-limit/limiters'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools } from '~/server/db'
import { exportCsv, importCsv, previewCsvByKind, setupCatalogCsvFixture } from './helpers/catalog-csv-fixture'

beforeEach(() => {
  resetCompositionForTests()
  composeServer()
  resetLimitersForTests()
  __clearImportPlansForTests()
})

afterEach(() => {
  __clearImportPlansForTests()
})

afterAll(async () => {
  await closePools()
})

describe('catalog.csv active column round-trip (BR-CAT-036)', () => {
  it('keeps product and SKU flags when an unedited export is re-imported', async () => {
    const fx = await setupCatalogCsvFixture('active-rt')
    const header = CATALOG_CSV_COLUMNS.join(',')
    await importCsv(
      fx.owner,
      'catalog',
      [
        header,
        'Minuman,P1,Teh,RETAIL,pcs,P1,,,1000,Y,Y,N,Y',
        'Minuman,P2,Kaos,RETAIL,pcs,P2-S,S,,2000,Y,Y,N,Y',
        'Minuman,P2,Kaos,RETAIL,pcs,P2-M,M,,2000,Y,Y,N,Y',
      ].join('\n'),
    )

    const products = await listProducts(fx.owner)
    const p1 = products.find((p) => p.code === 'P1')!
    const p2 = products.find((p) => p.code === 'P2')!
    // P1: product switched off on the product screen, its default SKU stays active.
    await updateProduct(fx.owner, { id: p1.id, isActive: false })
    // P2: product stays active, every variant switched off.
    for (const s of (await listProductVariants(fx.owner, p2.id)).skus) {
      await updateSku(fx.owner, { skuId: s.id, isActive: false })
    }

    const csv = await exportCsv(fx.owner, 'catalog')
    const report = await previewCsvByKind(fx.owner, 'catalog', csv, 'update')
    expect(report.valid).toBe(true)
    for (const counts of Object.values(report.summary)) {
      expect(counts.create).toBe(0)
      expect(counts.update).toBe(0)
    }

    const p1Skus = (await listProductVariants(fx.owner, p1.id)).skus
    expect(p1Skus.every((s) => s.isActive)).toBe(true)
  })

  it('still deactivates a product whose rows are all N while some SKU is active', async () => {
    const fx = await setupCatalogCsvFixture('active-off')
    const header = CATALOG_CSV_COLUMNS.join(',')
    await importCsv(fx.owner, 'catalog', `${header}\nMinuman,P1,Teh,RETAIL,pcs,P1,,,1000,Y,Y,N,Y`)

    const { result } = await importCsv(
      fx.owner,
      'catalog',
      `${header}\nMinuman,P1,Teh,RETAIL,pcs,P1,,,1000,Y,Y,N,N`,
      'update',
    )
    expect(result.updated.product).toBe(1)
    expect(result.updated.sku).toBe(0)

    const p1 = (await listProducts(fx.owner)).find((p) => p.code === 'P1')!
    expect(p1.isActive).toBe(false)
    expect((await listProductVariants(fx.owner, p1.id)).skus.every((s) => s.isActive)).toBe(true)
  })
})
