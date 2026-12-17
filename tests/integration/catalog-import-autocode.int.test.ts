import { sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  __clearImportPlansForTests,
  commitCatalogImport,
  listProductVariants,
  listProducts,
  previewCatalogImport,
} from '~/modules/catalog/public'
import { CATALOG_CSV_COLUMNS } from '~/modules/catalog/shared'
import { resetLimitersForTests } from '~/server/auth/rate-limit/limiters'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools } from '~/server/db'
import { importCsv, setupCatalogCsvFixture } from './helpers/catalog-csv-fixture'
import { withTestTenant } from './helpers/tenants'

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

describe('catalog.csv add mode without codes: preview (BR-CAT-051)', () => {
  it('counts auto-coded products and groups same-name variant rows into one product', async () => {
    const fx = await setupCatalogCsvFixture('auto-prev')
    const report = await previewCatalogImport(
      fx.owner,
      [
        HEADER,
        'Minuman,,Kopi Susu,RETAIL,pcs,,,,15000,Y,Y,N,Y',
        'Pakaian,,Kaos Polos,RETAIL,pcs,,S,,75000,Y,Y,N,Y',
        'Pakaian,,Kaos Polos,RETAIL,pcs,,M,,75000,Y,Y,N,Y',
      ].join('\n'),
      'auto.csv',
      'add',
    )

    expect(report.valid).toBe(true)
    expect(report.token).toBeTruthy()
    expect(report.autoCodeCount).toBe(2)
    expect(report.summary.product).toEqual({ create: 2, update: 0, unchanged: 0 })
    expect(report.summary.sku).toEqual({ create: 3, update: 0, unchanged: 0 })
  })

  it('rejects a name already used by an inactive product on every row of the group (EC-198)', async () => {
    const fx = await setupCatalogCsvFixture('auto-name')
    await importCsv(fx.owner, 'catalog', `${HEADER}\nMinuman,KP-OFF,Kopi Susu,RETAIL,pcs,KP-OFF,,,500,Y,Y,N,N`, 'add')

    const report = await previewCatalogImport(
      fx.owner,
      [HEADER, 'Minuman,,kopi SUSU,RETAIL,pcs,,,,15000,Y,Y,N,Y', 'Minuman,,Teh,RETAIL,pcs,,,,500,Y,Y,N,Y'].join('\n'),
      'dup-name.csv',
      'add',
    )
    expect(report.valid).toBe(false)
    const nameErrors = report.errors.filter((e) => e.code === 'PRODUCT_NAME_EXISTS')
    expect(nameErrors.map((e) => [e.row, e.column])).toEqual([[2, 'product_name']])
    expect(nameErrors[0]!.messageKey).toBe('import.error.productNameExists')
  })

  it('flags two variants of one auto-coded product that derive the same SKU code (EC-199)', async () => {
    const fx = await setupCatalogCsvFixture('auto-dupsku')
    const report = await previewCatalogImport(
      fx.owner,
      [
        HEADER,
        'Pakaian,,Kaos,RETAIL,pcs,,Merah,,1000,Y,Y,N,Y',
        'Pakaian,,Kaos,RETAIL,pcs,,Merak,,1000,Y,Y,N,Y',
      ].join('\n'),
      'dup-derived.csv',
      'add',
    )
    expect(report.valid).toBe(false)
    expect(report.errors.filter((e) => e.code === 'DUPLICATE_SKU_CODE').map((e) => e.row)).toEqual([2, 3])
  })

  it('treats a sku_code-only plain row as an explicit product code (no automatic code)', async () => {
    const fx = await setupCatalogCsvFixture('auto-skuonly')
    const report = await previewCatalogImport(
      fx.owner,
      `${HEADER}\nMinuman,,Kopi,RETAIL,pcs,KP-9,,,1000,Y,Y,N,Y`,
      'skuonly.csv',
      'add',
    )
    expect(report.valid).toBe(true)
    expect(report.autoCodeCount).toBeUndefined()
  })

  it('creates variant SKU codes from an explicit product code when sku_code is empty', async () => {
    const fx = await setupCatalogCsvFixture('auto-derived')
    await importCsv(
      fx.owner,
      'catalog',
      [
        HEADER,
        'Pakaian,KAOS-01,Kaos,RETAIL,pcs,,S / Merah,,1000,Y,Y,N,Y',
        'Pakaian,KAOS-01,Kaos,RETAIL,pcs,,Besar,,1000,Y,Y,N,Y',
      ].join('\n'),
      'add',
    )
    const product = (await listProducts(fx.owner)).find((p) => p.code === 'KAOS-01')!
    const skus = (await listProductVariants(fx.owner, product.id)).skus
    expect(skus.map((s) => s.skuCode).sort()).toEqual(['KAOS-01-BES', 'KAOS-01-S-MER'])
  })

  it('update mode still rejects empty codes', async () => {
    const fx = await setupCatalogCsvFixture('auto-update')
    const report = await previewCatalogImport(
      fx.owner,
      `${HEADER}\nMinuman,,Kopi,RETAIL,pcs,,,,1000,Y,Y,N,Y`,
      'u.csv',
      'update',
    )
    expect(report.valid).toBe(false)
    expect(report.errors.some((e) => e.column === 'product_code' && e.code === 'REQUIRED')).toBe(true)
  })
})

async function readCounter(tenantId: string, prefix: string): Promise<number | null> {
  return withTestTenant(tenantId, async (tx) => {
    const res = await tx.execute(
      sql`SELECT last_value FROM product_code_sequence WHERE tenant_id = ${tenantId}::uuid AND prefix = ${prefix}`,
    )
    const row = res.rows[0] as { last_value: string | number } | undefined
    return row ? Number(row.last_value) : null
  })
}

async function codesOf(fx: Awaited<ReturnType<typeof setupCatalogCsvFixture>>, name: string) {
  const product = (await listProducts(fx.owner)).find((p) => p.name === name)!
  const skus = (await listProductVariants(fx.owner, product.id)).skus
  return { productCode: product.code, skuCodes: skus.map((s) => s.skuCode).sort() }
}

describe('catalog.csv add mode without codes: commit (BR-CAT-051)', () => {
  it('assigns numbers in order of the first row, raises the counter, and returns the final codes', async () => {
    const fx = await setupCatalogCsvFixture('auto-commit')
    const { result } = await importCsv(
      fx.owner,
      'catalog',
      [
        HEADER,
        'Minuman,,Kopi Aren,RETAIL,pcs,,,,15000,Y,Y,N,Y',
        'Minuman,,Kopi Susu,RETAIL,pcs,,,,15000,Y,Y,N,Y',
        'Pakaian,,Kaos Polos,RETAIL,pcs,,S,,75000,Y,Y,N,Y',
        'Pakaian,,Kaos Polos,RETAIL,pcs,,M,,75000,Y,Y,N,Y',
      ].join('\n'),
      'add',
    )

    expect(result.autoCodes).toEqual([
      { name: 'Kopi Aren', code: 'KOPI-0001' },
      { name: 'Kopi Susu', code: 'KOPI-0002' },
      { name: 'Kaos Polos', code: 'KAOS-0001' },
    ])
    expect(await codesOf(fx, 'Kopi Aren')).toEqual({ productCode: 'KOPI-0001', skuCodes: ['KOPI-0001'] })
    expect(await codesOf(fx, 'Kopi Susu')).toEqual({ productCode: 'KOPI-0002', skuCodes: ['KOPI-0002'] })
    expect(await codesOf(fx, 'Kaos Polos')).toEqual({
      productCode: 'KAOS-0001',
      skuCodes: ['KAOS-0001-M', 'KAOS-0001-S'],
    })
    expect(await readCounter(fx.tenantId, 'KOPI')).toBe(2)
    expect(await readCounter(fx.tenantId, 'KAOS')).toBe(1)
  })

  it('continues after the counter in a later import and never reuses a number', async () => {
    const fx = await setupCatalogCsvFixture('auto-next')
    await importCsv(fx.owner, 'catalog', `${HEADER}\nMinuman,,Kopi Aren,RETAIL,pcs,,,,15000,Y,Y,N,Y`, 'add')
    const { result } = await importCsv(
      fx.owner,
      'catalog',
      `${HEADER}\nMinuman,,Kopi Susu,RETAIL,pcs,,,,15000,Y,Y,N,Y`,
      'add',
    )
    expect(result.autoCodes).toEqual([{ name: 'Kopi Susu', code: 'KOPI-0002' }])
  })

  it('skips codes used by existing products and by explicit codes in the same file', async () => {
    const fx = await setupCatalogCsvFixture('auto-skip')
    await importCsv(fx.owner, 'catalog', `${HEADER}\nMinuman,kopi-0001,Kopi Lama,RETAIL,pcs,,,,1000,Y,Y,N,Y`, 'add')

    const { result } = await importCsv(
      fx.owner,
      'catalog',
      [
        HEADER,
        'Minuman,,Kopi Aren,RETAIL,pcs,,,,15000,Y,Y,N,Y',
        'Minuman,KOPI-0002,Kopi Manual,RETAIL,pcs,,,,2000,Y,Y,N,Y',
        'Minuman,,Kopi Susu,RETAIL,pcs,,,,15000,Y,Y,N,Y',
      ].join('\n'),
      'add',
    )
    expect(result.autoCodes).toEqual([
      { name: 'Kopi Aren', code: 'KOPI-0003' },
      { name: 'Kopi Susu', code: 'KOPI-0004' },
    ])
  })

  it('takes the next free number when another admin used the preview number meanwhile', async () => {
    const fx = await setupCatalogCsvFixture('auto-race-free')
    const preview = await previewCatalogImport(
      fx.owner,
      `${HEADER}\nMinuman,,Kopi Aren,RETAIL,pcs,,,,15000,Y,Y,N,Y`,
      'race.csv',
      'add',
    )
    expect(preview.valid).toBe(true)
    await importCsv(fx.owner, 'catalog', `${HEADER}\nLain,KOPI-0001,Kopi Lain,RETAIL,pcs,,,,1000,Y,Y,N,Y`, 'add')

    const committed = await commitCatalogImport(fx.owner, preview.token!)
    expect(committed.autoCodes).toEqual([{ name: 'Kopi Aren', code: 'KOPI-0002' }])
  })

  it('leaves the counter untouched when the commit is rejected', async () => {
    const fx = await setupCatalogCsvFixture('auto-rollback')
    const preview = await previewCatalogImport(
      fx.owner,
      [
        HEADER,
        'Minuman,,Kopi Aren,RETAIL,pcs,,,,15000,Y,Y,N,Y',
        'Minuman,KP-RACE,Teh,RETAIL,pcs,KP-RACE,,,500,Y,Y,N,Y',
      ].join('\n'),
      'rollback.csv',
      'add',
    )
    expect(preview.valid).toBe(true)
    await importCsv(fx.owner, 'catalog', `${HEADER}\nMinuman,KP-RACE,Pemenang,RETAIL,pcs,KP-RACE,,,500,Y,Y,N,Y`, 'add')

    await expect(commitCatalogImport(fx.owner, preview.token!)).rejects.toThrow(/admin\.import\.dataChanged/)
    expect(await readCounter(fx.tenantId, 'KOPI')).toBeNull()
  })

  it('skips a number whose derived variant SKU code is already used by another product', async () => {
    const fx = await setupCatalogCsvFixture('auto-sku-clash')
    await importCsv(
      fx.owner,
      'catalog',
      `${HEADER}\nPakaian,LAIN-1,Lain,RETAIL,pcs,KAOS-0001-S,S,,1000,Y,Y,N,Y`,
      'add',
    )

    const { result } = await importCsv(
      fx.owner,
      'catalog',
      `${HEADER}\nPakaian,,Kaos,RETAIL,pcs,,S,,1000,Y,Y,N,Y`,
      'add',
    )
    expect(result.autoCodes).toEqual([{ name: 'Kaos', code: 'KAOS-0002' }])
    expect(await codesOf(fx, 'Kaos')).toEqual({ productCode: 'KAOS-0002', skuCodes: ['KAOS-0002-S'] })
  })
})

describe('catalog.csv add mode without codes: scale and concurrency (BR-CAT-051)', () => {
  it('numbers many products of one prefix in file order with a single counter update', async () => {
    const fx = await setupCatalogCsvFixture('auto-bulk')
    const names = Array.from({ length: 150 }, (_, i) => `Kopi Rasa ${i + 1}`)
    const { result } = await importCsv(
      fx.owner,
      'catalog',
      [HEADER, ...names.map((n) => `Minuman,,${n},RETAIL,pcs,,,,1000,Y,Y,N,Y`)].join('\n'),
      'add',
    )
    expect(result.autoCodes).toHaveLength(150)
    expect(result.autoCodes![0]).toEqual({ name: 'Kopi Rasa 1', code: 'KOPI-0001' })
    expect(result.autoCodes![149]).toEqual({ name: 'Kopi Rasa 150', code: 'KOPI-0150' })
    expect(await readCounter(fx.tenantId, 'KOPI')).toBe(150)
  })

  it('two commits at the same time never leave duplicate codes and fail with the stale-data message', async () => {
    const fx = await setupCatalogCsvFixture('auto-parallel')
    const previews = await Promise.all(
      ['Kopi A', 'Kopi B'].map((name) =>
        previewCatalogImport(
          fx.owner,
          `${HEADER}\nMinuman,,${name},RETAIL,pcs,,,,1000,Y,Y,N,Y`,
          `${name}.csv`,
          'add',
        ),
      ),
    )
    const results = await Promise.allSettled(previews.map((p) => commitCatalogImport(fx.owner, p.token!)))

    for (const r of results) {
      if (r.status === 'rejected') expect(String((r.reason as Error).message)).toMatch(/admin\.import\.dataChanged/)
    }
    const fulfilled = results.filter((r) => r.status === 'fulfilled').length
    expect(fulfilled).toBeGreaterThan(0)
    const codes = (await listProducts(fx.owner)).map((p) => p.code)
    expect(codes).toHaveLength(fulfilled)
    expect(new Set(codes).size).toBe(codes.length)
  })

  it('explains two code-less plain rows with the same name instead of a generic SKU error', async () => {
    const fx = await setupCatalogCsvFixture('auto-samename')
    const report = await previewCatalogImport(
      fx.owner,
      [
        HEADER,
        'Minuman,,Kopi,RETAIL,pcs,,,,1000,Y,Y,N,Y',
        'Minuman,,kopi ,RETAIL,pcs,,,,1000,Y,Y,N,Y',
      ].join('\n'),
      'same-name.csv',
      'add',
    )
    expect(report.valid).toBe(false)
    expect(report.errors.filter((e) => e.code === 'DUPLICATE_SKU_CODE').map((e) => [e.row, e.messageKey])).toEqual([
      [2, 'import.error.duplicateAutoName'],
      [3, 'import.error.duplicateAutoName'],
    ])
  })
})
