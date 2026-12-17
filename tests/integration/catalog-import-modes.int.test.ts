import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  __clearImportPlansForTests,
  commitCatalogImport,
  createCategory,
  listProducts,
  previewCatalogImport,
} from '~/modules/catalog/public'
import { CATALOG_CSV_COLUMNS } from '~/modules/catalog/shared'
import { resetLimitersForTests } from '~/server/auth/rate-limit/limiters'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools } from '~/server/db'
import { importCsv, setupCatalogCsvFixture } from './helpers/catalog-csv-fixture'

const HEADER = CATALOG_CSV_COLUMNS.join(',')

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

describe('catalog.csv import modes (BR-CAT-037 item 2)', () => {
  it('Add rejects every row of an existing product (also an inactive one) and reports the mismatch count', async () => {
    const fx = await setupCatalogCsvFixture('mode-add')
    await importCsv(
      fx.owner,
      'catalog',
      [
        HEADER,
        'Minuman,KP-1,Kopi,RETAIL,pcs,KP-1,,,1000,Y,Y,N,Y',
        'Pakaian,KA-1,Kaos,RETAIL,pcs,KA-1-S,S,,2000,Y,Y,N,Y',
        'Pakaian,KA-1,Kaos,RETAIL,pcs,KA-1-M,M,,2000,Y,Y,N,Y',
        'Minuman,KP-OFF,Teh,RETAIL,pcs,KP-OFF,,,500,Y,Y,N,N',
      ].join('\n'),
    )

    const report = await previewCatalogImport(
      fx.owner,
      [
        HEADER,
        'Minuman,KP-1,Kopi,RETAIL,pcs,KP-1,,,1000,Y,Y,N,Y',
        'Pakaian,KA-1,Kaos,RETAIL,pcs,KA-1-S,S,,2000,Y,Y,N,Y',
        'Pakaian,KA-1,Kaos,RETAIL,pcs,KA-1-M,M,,2000,Y,Y,N,Y',
        'Minuman,KP-OFF,Teh,RETAIL,pcs,KP-OFF,,,500,Y,Y,N,N',
        'Minuman,KP-NEW,Baru,RETAIL,pcs,KP-NEW,,,700,Y,Y,N,Y',
      ].join('\n'),
      'mixed.csv',
      'add',
    )

    expect(report.valid).toBe(false)
    expect(report.token).toBeUndefined()
    const existsRows = report.errors.filter((e) => e.code === 'PRODUCT_EXISTS').map((e) => e.row)
    expect(existsRows.sort((a, b) => a - b)).toEqual([2, 3, 4, 5])
    expect(report.errors.some((e) => e.row === 6)).toBe(false)
    expect(report.modeMismatch).toEqual({ mode: 'add', rowCount: 4 })
  })

  it('Add creates new products and reuses or creates categories', async () => {
    const fx = await setupCatalogCsvFixture('mode-add-new')
    await createCategory(fx.owner, { name: 'Minuman' })

    const { report, result } = await importCsv(
      fx.owner,
      'catalog',
      [
        HEADER,
        'Minuman,KP-1,Kopi,RETAIL,pcs,KP-1,,,1000,Y,Y,N,Y',
        'KategoriBaru,KP-2,Teh,RETAIL,pcs,KP-2,,,500,Y,Y,N,Y',
      ].join('\n'),
      'add',
    )
    expect(report.summary.product).toEqual({ create: 2, update: 0, unchanged: 0 })
    expect(report.summary.category).toEqual({ create: 1, update: 0, unchanged: 1 })
    expect(result.created.product).toBe(2)
    expect((await listProducts(fx.owner)).map((p) => p.code).sort()).toEqual(['KP-1', 'KP-2'])
  })

  it('Update changes existing products and rejects new ones with a mismatch count', async () => {
    const fx = await setupCatalogCsvFixture('mode-update')
    await importCsv(fx.owner, 'catalog', `${HEADER}\nMinuman,KP-1,Kopi,RETAIL,pcs,KP-1,,,1000,Y,Y,N,Y`, 'add')

    const ok = await previewCatalogImport(
      fx.owner,
      `${HEADER}\nMinuman,KP-1,Kopi Baru,RETAIL,pcs,KP-1,,,1000,Y,Y,N,Y`,
      'ok.csv',
      'update',
    )
    expect(ok.valid).toBe(true)
    expect(ok.summary.product).toEqual({ create: 0, update: 1, unchanged: 0 })

    const mixed = await previewCatalogImport(
      fx.owner,
      [
        HEADER,
        'Minuman,KP-1,Kopi Baru,RETAIL,pcs,KP-1,,,1000,Y,Y,N,Y',
        'Minuman,KP-9,Lain,RETAIL,pcs,KP-9,,,100,Y,Y,N,Y',
      ].join('\n'),
      'mixed.csv',
      'update',
    )
    expect(mixed.valid).toBe(false)
    expect(mixed.errors.some((e) => e.row === 3 && e.code === 'UNKNOWN_PRODUCT')).toBe(true)
    expect(mixed.modeMismatch).toEqual({ mode: 'update', rowCount: 1 })
  })

  it('Update still requires a product code on every row', async () => {
    const fx = await setupCatalogCsvFixture('mode-update-code')
    const report = await previewCatalogImport(
      fx.owner,
      `${HEADER}\nMinuman,,Kopi,RETAIL,pcs,,,,1000,Y,Y,N,Y`,
      'nocode.csv',
      'update',
    )
    expect(report.valid).toBe(false)
    expect(report.errors.some((e) => e.row === 2 && e.column === 'product_code' && e.code === 'REQUIRED')).toBe(true)
  })

  it('Add aborts the whole commit when another admin created the same code after the preview (D18)', async () => {
    const fx = await setupCatalogCsvFixture('mode-add-race')
    const preview = await previewCatalogImport(
      fx.owner,
      `${HEADER}\nMinuman,KP-RACE,Kopi,RETAIL,pcs,KP-RACE,,,1000,Y,Y,N,Y`,
      'race.csv',
      'add',
    )
    expect(preview.valid).toBe(true)

    await importCsv(
      fx.owner,
      'catalog',
      `${HEADER}\nMinuman,KP-RACE,Pemenang,RETAIL,pcs,KP-RACE,,,1000,Y,Y,N,Y`,
      'add',
    )
    await expect(commitCatalogImport(fx.owner, preview.token!)).rejects.toThrow(/admin\.import\.dataChanged/)
    const products = await listProducts(fx.owner)
    expect(products.filter((p) => p.code === 'KP-RACE')).toHaveLength(1)
    expect(products.find((p) => p.code === 'KP-RACE')!.name).toBe('Pemenang')
  })
})
