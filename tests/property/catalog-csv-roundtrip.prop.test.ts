import fc from 'fast-check'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { toCsv } from '~/lib/format/csv'
import {
  __clearHasTransactionsPortForTests,
  __clearImportPlansForTests,
} from '~/modules/catalog/public'
import { normalizeCsvHeader, parseCsv } from '~/modules/catalog/server/csv/parse-csv'
import {
  AVAILABILITY_CSV_FIXED_COLUMNS,
  CATALOG_CSV_COLUMNS,
  CSV_KINDS,
  PRICE_CSV_FIXED_COLUMNS,
  UOM_CSV_COLUMNS,
} from '~/modules/catalog/shared'
import {
  __clearDeviceAuthCacheForTests,
  __clearTenantCacheForTests,
} from '~/modules/identity/public'
import { resetLimitersForTests } from '~/server/auth/rate-limit/limiters'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools } from '~/server/db'
import {
  commitCsvByKind,
  exportCsv,
  importCsv,
  previewCsvByKind,
  setupCatalogCsvFixture,
} from '../integration/helpers/catalog-csv-fixture'

const OUTLET_NAMES = ['Kuta, Bali', 'Café Ubud', 'Sanur'] as const
const PRODUCT_NAMES = ['Kopi, Susu', 'Teh "Tarik"', 'Crème', '=SUM(A1)', 'Roti'] as const
const CATEGORIES = ['Minuman', 'Minuman > Kopi', 'Makanan'] as const
const FACTORS = ['2', '6', '12', '24', '1.5', '0.25'] as const

interface ModelSku {
  skuCode: string
  variantLabel: string | null
  active: boolean
  baseBarcodes: string[]
  extraUoms: Array<{ uom: 'dus' | 'pak'; factor: string; barcodes: string[] }>
  prices: Record<string, number | null>
  availability: Record<string, 'AVAILABLE' | 'UNAVAILABLE' | null>
}

interface ModelProduct {
  code: string
  name: string
  category: string
  type: 'RETAIL' | 'MENU_FNB'
  active: boolean
  hasVariants: boolean
  skus: ModelSku[]
}

const mostlyActiveArb = fc.integer({ min: 0, max: 9 }).map((n) => n < 8)

const rawModelArb = fc.array(
  fc.record({
    name: fc.constantFrom(...PRODUCT_NAMES),
    category: fc.constantFrom(...CATEGORIES),
    type: fc.constantFrom<'RETAIL' | 'MENU_FNB'>('RETAIL', 'MENU_FNB'),
    active: mostlyActiveArb,
    hasVariants: fc.boolean(),
    rawSkus: fc.array(
      fc.record({
        active: mostlyActiveArb,
        baseBarcodesCount: fc.integer({ min: 0, max: 2 }),
        barcodesLeadingZero: fc.array(fc.boolean(), { minLength: 6, maxLength: 6 }),
        extraUomChoice: fc.constantFrom<'none' | 'dus' | 'pak' | 'both'>('none', 'dus', 'pak', 'both'),
        dusFactor: fc.constantFrom(...FACTORS),
        pakFactor: fc.constantFrom(...FACTORS),
        dusBarcodesCount: fc.integer({ min: 0, max: 2 }),
        pakBarcodesCount: fc.integer({ min: 0, max: 2 }),
        defaultBasePrice: fc.option(fc.integer({ min: 0, max: 5_000_000 }), { nil: null }),
        defaultDusPrice: fc.option(fc.integer({ min: 0, max: 5_000_000 }), { nil: null }),
        outletBasePrices: fc.tuple(
          fc.option(fc.integer({ min: 0, max: 5_000_000 }), { nil: null }),
          fc.option(fc.integer({ min: 0, max: 5_000_000 }), { nil: null }),
          fc.option(fc.integer({ min: 0, max: 5_000_000 }), { nil: null }),
        ),
        availChoices: fc.tuple(
          fc.constantFrom<'AVAILABLE' | 'UNAVAILABLE' | null>('AVAILABLE', 'UNAVAILABLE', null),
          fc.constantFrom<'AVAILABLE' | 'UNAVAILABLE' | null>('AVAILABLE', 'UNAVAILABLE', null),
          fc.constantFrom<'AVAILABLE' | 'UNAVAILABLE' | null>('AVAILABLE', 'UNAVAILABLE', null),
        ),
      }),
      { minLength: 1, maxLength: 3 },
    ),
  }),
  { minLength: 1, maxLength: 6 },
)

const modelArb: fc.Arbitrary<ModelProduct[]> = rawModelArb.map((rawProds) => {
  let bcSeq = 1
  const nextBarcode = (len8: boolean): string => {
    const seq = bcSeq++
    return len8
      ? `070${String(seq).padStart(5, '0')}`
      : `0899${String(seq).padStart(9, '0')}`
  }

  return rawProds.map((p, pIdx) => {
    const prodCode = `P${pIdx + 1}`
    const skuCount = p.hasVariants ? p.rawSkus.length : 1
    const skus: ModelSku[] = []

    for (let sIdx = 0; sIdx < skuCount; sIdx += 1) {
      const r = p.rawSkus[sIdx]!
      const skuCode = p.hasVariants ? `${prodCode}-${sIdx + 1}` : prodCode
      const variantLabel = p.hasVariants ? `Ukuran ${sIdx + 1}` : null
      const baseBarcodes: string[] = []
      for (let b = 0; b < r.baseBarcodesCount; b += 1) {
        baseBarcodes.push(nextBarcode(r.barcodesLeadingZero[b % r.barcodesLeadingZero.length]!))
      }

      const extraUoms: ModelSku['extraUoms'] = []
      if (r.extraUomChoice === 'dus' || r.extraUomChoice === 'both') {
        const bcs: string[] = []
        for (let b = 0; b < r.dusBarcodesCount; b += 1) {
          bcs.push(nextBarcode(r.barcodesLeadingZero[(b + 2) % r.barcodesLeadingZero.length]!))
        }
        extraUoms.push({ uom: 'dus', factor: r.dusFactor, barcodes: bcs })
      }
      if (r.extraUomChoice === 'pak' || r.extraUomChoice === 'both') {
        const bcs: string[] = []
        for (let b = 0; b < r.pakBarcodesCount; b += 1) {
          bcs.push(nextBarcode(r.barcodesLeadingZero[(b + 4) % r.barcodesLeadingZero.length]!))
        }
        extraUoms.push({ uom: 'pak', factor: r.pakFactor, barcodes: bcs })
      }

      const prices: Record<string, number | null> = {
        'pcs::default': r.defaultBasePrice,
        'dus::default': r.defaultDusPrice,
      }
      for (let o = 0; o < OUTLET_NAMES.length; o += 1) {
        prices[`pcs::${OUTLET_NAMES[o]}`] = r.outletBasePrices[o]!
      }

      const effectivelyActive = p.active && r.active
      const availability: Record<string, 'AVAILABLE' | 'UNAVAILABLE' | null> = {}
      for (let o = 0; o < OUTLET_NAMES.length; o += 1) {
        const wanted = r.availChoices[o]!
        // Inactive SKUs cannot be set to AVAILABLE via CSV (ITEM_INACTIVE rule).
        availability[OUTLET_NAMES[o]!] =
          !effectivelyActive && wanted === 'AVAILABLE' ? 'UNAVAILABLE' : wanted
      }

      skus.push({
        skuCode,
        variantLabel,
        active: effectivelyActive,
        baseBarcodes,
        extraUoms,
        prices,
        availability,
      })
    }

    return {
      code: prodCode,
      name: p.name,
      category: p.category,
      type: p.type,
      active: p.active,
      hasVariants: p.hasVariants,
      skus,
    }
  })
})

function buildSeedCsvs(model: ModelProduct[]) {
  const catalogRows: Array<Array<string | number>> = []
  const uomRows: Array<Array<string | number>> = []
  const priceRows: Array<Array<string | number | null>> = []
  const availRows: Array<Array<string | number | null>> = []

  for (const prod of model) {
    for (const sku of prod.skus) {
      catalogRows.push([
        prod.category,
        prod.code,
        prod.name,
        prod.type,
        'pcs',
        sku.skuCode,
        sku.variantLabel ?? '',
        sku.baseBarcodes.join('|'),
        '',
        'Y',
        'Y',
        'N',
        sku.active ? 'Y' : 'N',
        'Y',
      ])

      for (const extra of sku.extraUoms) {
        uomRows.push([
          sku.skuCode,
          extra.uom,
          extra.factor,
          'N',
          extra.barcodes.join('|'),
          prod.name,
          sku.variantLabel ?? '',
        ])
      }

      priceRows.push([
        sku.skuCode,
        'pcs',
        prod.name,
        sku.variantLabel ?? '',
        sku.prices['pcs::default'] ?? null,
        ...OUTLET_NAMES.map((o) => sku.prices[`pcs::${o}`] ?? null),
      ])
      if (sku.extraUoms.some((u) => u.uom === 'dus')) {
        priceRows.push([
          sku.skuCode,
          'dus',
          prod.name,
          sku.variantLabel ?? '',
          sku.prices['dus::default'] ?? null,
          ...OUTLET_NAMES.map(() => null),
        ])
      }

      availRows.push([
        sku.skuCode,
        prod.name,
        sku.variantLabel ?? '',
        ...OUTLET_NAMES.map((o) => sku.availability[o] ?? null),
      ])
    }
  }

  return {
    catalog: toCsv(catalogRows, CATALOG_CSV_COLUMNS, { withBom: false }),
    uom:
      uomRows.length > 0
        ? toCsv(uomRows, UOM_CSV_COLUMNS, { withBom: false })
        : null,
    price: toCsv(priceRows, [...PRICE_CSV_FIXED_COLUMNS, ...OUTLET_NAMES], { withBom: false }),
    availability: toCsv(availRows, [...AVAILABILITY_CSV_FIXED_COLUMNS, ...OUTLET_NAMES], {
      withBom: false,
    }),
  }
}

describe('Catalog CSV 4-kind export -> import round-trip property (BR-CAT-036..041)', () => {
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
    'every random catalog with quotes, commas, accents, formulas, zero-padded barcodes & prices round-trips cleanly',
    async () => {
      await fc.assert(
        fc.asyncProperty(modelArb, async (model) => {
          const fx = await setupCatalogCsvFixture('prop', OUTLET_NAMES)
          const seed = buildSeedCsvs(model)

          await importCsv(fx.owner, 'catalog', seed.catalog)
          if (seed.uom) {
            await importCsv(fx.owner, 'uom', seed.uom)
          }
          await importCsv(fx.owner, 'price', seed.price)
          await importCsv(fx.owner, 'availability', seed.availability)

          for (const kind of CSV_KINDS) {
            const exported = await exportCsv(fx.owner, kind)
            const report = await previewCsvByKind(fx.owner, kind, exported, 'update')
            expect(report.valid, `${kind} preview errors: ${JSON.stringify(report.errors)}`).toBe(
              true,
            )
            for (const [entity, counts] of Object.entries(report.summary)) {
              expect(counts.create, `${kind}.${entity}.create`).toBe(0)
              expect(counts.update, `${kind}.${entity}.update`).toBe(0)
              expect(counts.deactivate ?? 0, `${kind}.${entity}.deactivate`).toBe(0)
            }
            const commitRes = await commitCsvByKind(fx.owner, kind, report.token!)
            expect(commitRes.versionBumped).toBe(false)
          }

          // Lightweight semantic check on exported prices.csv & uoms.csv
          const exportedPrices = await exportCsv(fx.owner, 'price')
          const parsedPrices = parseCsv<string>(exportedPrices, {
            aliases: Object.fromEntries(
              [...PRICE_CSV_FIXED_COLUMNS, ...OUTLET_NAMES].map((c) => [normalizeCsvHeader(c), c]),
            ),
            requiredColumns: ['sku_code', 'uom'],
          })
          const priceRowMap = new Map(
            parsedPrices.rows.map((r) => [`${r.cells.sku_code}::${r.cells.uom}`, r.cells]),
          )
          for (const prod of model) {
            for (const sku of prod.skus) {
              const pcsCells = priceRowMap.get(`${sku.skuCode}::pcs`)
              expect(pcsCells).toBeDefined()
              const expectedDefault = sku.prices['pcs::default']
              expect(pcsCells!.default_price ?? '').toBe(
                expectedDefault !== null && expectedDefault !== undefined
                  ? String(expectedDefault)
                  : '',
              )
              for (const outletName of OUTLET_NAMES) {
                const expectedOutlet = sku.prices[`pcs::${outletName}`]
                expect(pcsCells![outletName] ?? '').toBe(
                  expectedOutlet !== null && expectedOutlet !== undefined
                    ? String(expectedOutlet)
                    : '',
                )
              }
            }
          }

          const exportedUoms = await exportCsv(fx.owner, 'uom')
          const parsedUoms = parseCsv<string>(exportedUoms, {
            aliases: Object.fromEntries(UOM_CSV_COLUMNS.map((c) => [c, c])),
            requiredColumns: ['sku_code', 'uom'],
          })
          const uomRowMap = new Map(
            parsedUoms.rows.map((r) => [`${r.cells.sku_code}::${r.cells.uom}`, r.cells]),
          )
          for (const prod of model) {
            for (const sku of prod.skus) {
              for (const extra of sku.extraUoms) {
                const cells = uomRowMap.get(`${sku.skuCode}::${extra.uom}`)
                expect(cells).toBeDefined()
                expect(cells!.factor).toBe(extra.factor)
                expect(cells!.barcode ?? '').toBe(extra.barcodes.join('|'))
              }
            }
          }
        }),
        { numRuns: 12 },
      )
    },
    600_000,
  )
})
