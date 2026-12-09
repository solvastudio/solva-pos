import { describe, expect, it } from 'vitest'
import { createErrorCollector, parseAndValidateCatalogCsvRows } from './catalog-csv'
import { applyAutoCodes, isAutoCodePlaceholder, resolveRowCodes } from './catalog-auto-code'

const HEADER = 'category,product_code,product_name,type,base_uom,sku_code,variant_label'

function parse(lines: string[], mode: 'add' | 'update' = 'add') {
  return parseAndValidateCatalogCsvRows([HEADER, ...lines].join('\n'), mode)
}

describe('catalog.csv structural parse by mode (BR-CAT-051)', () => {
  it('add: both codes empty makes an auto-coded product', () => {
    const res = parse(['Minuman,,Kopi Susu,RETAIL,pcs,,'])
    expect(res.errors).toEqual([])
    expect(res.rows[0]).toMatchObject({ productCode: '', skuCode: '', autoProductCode: true, skuDerived: true })
  })

  it('add: a plain product with only sku_code uses it as the product code', () => {
    const res = parse(['Minuman,,Kopi,RETAIL,pcs,KP-9,'])
    expect(res.errors).toEqual([])
    expect(res.rows[0]).toMatchObject({
      productCode: 'KP-9',
      skuCode: 'KP-9',
      autoProductCode: false,
      skuDerived: false,
    })
  })

  it('add: a sku_code used as product code must still fit the 30 character product code limit', () => {
    const res = parse([`Minuman,,Kopi,RETAIL,pcs,${'A'.repeat(31)},`])
    expect(res.rows).toHaveLength(0)
    expect(res.errors).toEqual([
      expect.objectContaining({ row: 2, column: 'sku_code', code: 'INVALID_FORMAT' }),
    ])
  })

  it('add: a variant row may leave sku_code empty and may leave product_code empty', () => {
    const res = parse(['Pakaian,,Kaos,RETAIL,pcs,,S', 'Pakaian,KA-1,Kemeja,RETAIL,pcs,,M'])
    expect(res.errors).toEqual([])
    expect(res.rows[0]).toMatchObject({ autoProductCode: true, skuDerived: true })
    expect(res.rows[1]).toMatchObject({ productCode: 'KA-1', autoProductCode: false, skuDerived: true })
  })

  it('update: empty product_code and empty variant sku_code stay REQUIRED', () => {
    const res = parse(['Minuman,,Kopi,RETAIL,pcs,,', 'Pakaian,KA-1,Kaos,RETAIL,pcs,,S'], 'update')
    expect(res.rows).toHaveLength(0)
    expect(res.errors.map((e) => [e.row, e.column, e.code])).toEqual([
      [2, 'product_code', 'REQUIRED'],
      [3, 'sku_code', 'REQUIRED'],
    ])
  })
})

describe('resolveRowCodes (BR-CAT-051)', () => {
  it('groups rows without a code by trimmed, case-insensitive product name', () => {
    const col = createErrorCollector()
    const parsed = parse([
      'Minuman,,Kopi Susu,RETAIL,pcs,,',
      'Minuman,,Teh,RETAIL,pcs,,',
      'Minuman,,  kopi susu ,RETAIL,pcs,,',
    ])
    const res = resolveRowCodes(parsed.rows, col)

    expect(res.groups).toHaveLength(2)
    expect(res.groups[0]).toMatchObject({
      placeholder: '~auto-1',
      name: 'Kopi Susu',
      nameKey: 'kopi susu',
      firstRow: 2,
      rowNumbers: [2, 4],
    })
    expect(res.groups[1]).toMatchObject({ placeholder: '~auto-2', firstRow: 3, rowNumbers: [3] })
    expect(res.rows.map((r) => r.productCode)).toEqual(['~auto-1', '~auto-2', '~auto-1'])
    expect(res.rows[1]!.skuCode).toBe('~auto-2')
    expect(isAutoCodePlaceholder(res.rows[0]!.skuCode)).toBe(true)
    expect(col.totalErrors).toBe(0)
  })

  it('gives each variant row of an auto-coded product its own placeholder SKU code', () => {
    const col = createErrorCollector()
    const parsed = parse(['Pakaian,,Kaos Polos,RETAIL,pcs,,S', 'Pakaian,,Kaos Polos,RETAIL,pcs,,M'])
    const res = resolveRowCodes(parsed.rows, col)
    expect(res.groups).toHaveLength(1)
    expect(res.rows.map((r) => r.skuCode)).toEqual(['~auto-1#2', '~auto-1#3'])
    expect(col.totalErrors).toBe(0)
  })

  it('keeps an explicit sku_code of an auto-coded variant row', () => {
    const col = createErrorCollector()
    const parsed = parse(['Pakaian,,Kaos Polos,RETAIL,pcs,KAOS-S,S', 'Pakaian,,Kaos Polos,RETAIL,pcs,,M'])
    const res = resolveRowCodes(parsed.rows, col)
    expect(res.rows.map((r) => r.skuCode)).toEqual(['KAOS-S', '~auto-1#3'])
  })

  it('derives the SKU code of a variant row under an explicit product code', () => {
    const col = createErrorCollector()
    const parsed = parse(['Pakaian,KAOS-01,Kaos,RETAIL,pcs,,S / Merah', 'Pakaian,KAOS-01,Kaos,RETAIL,pcs,,Besar'])
    const res = resolveRowCodes(parsed.rows, col)
    expect(res.groups).toEqual([])
    expect(res.rows.map((r) => r.skuCode)).toEqual(['KAOS-01-S-MER', 'KAOS-01-BES'])
  })

  it('flags two variants of one auto-coded product whose derived codes collide (EC-199)', () => {
    const col = createErrorCollector()
    const parsed = parse(['Pakaian,,Kaos,RETAIL,pcs,,Merah', 'Pakaian,,Kaos,RETAIL,pcs,,Merak', 'Pakaian,,Kaos,RETAIL,pcs,,Biru'])
    resolveRowCodes(parsed.rows, col)
    expect(col.errors.map((e) => [e.row, e.code])).toEqual([
      [2, 'DUPLICATE_SKU_CODE'],
      [3, 'DUPLICATE_SKU_CODE'],
    ])
  })
})

describe('applyAutoCodes', () => {
  const plan = {
    productsToWrite: [
      { id: 'p1', code: '~auto-1' },
      { id: 'p2', code: 'MANUAL-1' },
    ],
    skusToWrite: [
      { id: 's1', skuCode: '~auto-1#2' },
      { id: 's2', skuCode: '~auto-1#3' },
      { id: 's3', skuCode: 'MANUAL-1' },
      { id: 's4', skuCode: 'KEEP-ME' },
    ],
    autoCodeGroups: [
      {
        placeholder: '~auto-1',
        productId: 'p1',
        name: 'Kaos',
        prefix: 'KAOS',
        firstRow: 2,
        skuRules: [
          { skuId: 's1', kind: 'variant' as const, variantLabel: 'S' },
          { skuId: 's2', kind: 'variant' as const, variantLabel: 'S / Merah' },
        ],
      },
    ],
  }

  it('returns a new plan with final product and SKU codes and leaves the input untouched', () => {
    const out = applyAutoCodes(plan, new Map([['~auto-1', 'KAOS-0001']]))
    expect(out.productsToWrite).toEqual([
      { id: 'p1', code: 'KAOS-0001' },
      { id: 'p2', code: 'MANUAL-1' },
    ])
    expect(out.skusToWrite).toEqual([
      { id: 's1', skuCode: 'KAOS-0001-S' },
      { id: 's2', skuCode: 'KAOS-0001-S-MER' },
      { id: 's3', skuCode: 'MANUAL-1' },
      { id: 's4', skuCode: 'KEEP-ME' },
    ])
    expect(plan.productsToWrite[0]!.code).toBe('~auto-1')
    expect(plan.skusToWrite[0]!.skuCode).toBe('~auto-1#2')
  })

  it('uses the product code as SKU code for a plain product and returns the same plan when nothing is auto-coded', () => {
    const plain = {
      productsToWrite: [{ id: 'p1', code: '~auto-1' }],
      skusToWrite: [{ id: 's1', skuCode: '~auto-1' }],
      autoCodeGroups: [
        {
          placeholder: '~auto-1',
          productId: 'p1',
          name: 'Kopi',
          prefix: 'KOPI',
          firstRow: 2,
          skuRules: [{ skuId: 's1', kind: 'product' as const, variantLabel: null }],
        },
      ],
    }
    const out = applyAutoCodes(plain, new Map([['~auto-1', 'KOPI-0001']]))
    expect(out.productsToWrite[0]!.code).toBe('KOPI-0001')
    expect(out.skusToWrite[0]!.skuCode).toBe('KOPI-0001')

    const empty = { productsToWrite: [], skusToWrite: [], autoCodeGroups: [] }
    expect(applyAutoCodes(empty, new Map())).toBe(empty)
  })

  it('throws when a group has no assigned code', () => {
    expect(() => applyAutoCodes(plan, new Map())).toThrow(/Missing automatic code/)
  })
})
