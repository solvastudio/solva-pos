import { describe, expect, it } from 'vitest'
import { importKeyForTypeChangeBlock } from './catalog-import'
import { parseAndValidateCatalogCsvRows } from './catalog-csv'

describe('catalog-import row validation', () => {
  it('validates fields and maps all structural row error codes cleanly', () => {
    const csv = [
      'category,product_code,product_name,type,base_uom,sku_code,variant_label,barcode,default_price,taxable,track_stock,open_price,active',
      'Minuman > Kopi,KP-1,Kopi Susu,RETAIL,pcs,KP-1,,899001,15000,Y,Y,N,Y',
      ',BAD CODE!,Missing Cat,INVALID,P$C,,Reg,,abc,MAYBE,X,Z,?',
      'A > B > C,KP-2,Depth 3,RETAIL,pcs,KP-2,,, -5,Y,Y,N,Y',
    ].join('\n')

    const res = parseAndValidateCatalogCsvRows(csv, 'update')
    expect(res.rows).toHaveLength(1)
    expect(res.rows[0]!.categorySegments).toEqual(['Minuman', 'Kopi'])
    expect(res.totalErrors).toBeGreaterThanOrEqual(8)

    const codes = new Set(res.errors.map((e) => e.code))
    expect(codes.has('REQUIRED')).toBe(true)
    expect(codes.has('INVALID_FORMAT')).toBe(true)
    expect(codes.has('CATEGORY_DEPTH')).toBe(true)
    expect(codes.has('PRICE_RANGE')).toBe(true)
  })

  it('parses pipe-separated barcodes and enforces the non-variant SKU code rule', () => {
    const header =
      'category,product_code,product_name,type,base_uom,sku_code,variant_label,barcode,default_price,taxable,track_stock,open_price,active'
    const res = parseAndValidateCatalogCsvRows(
      [
        header,
        'Minuman,KP-1,Kopi,RETAIL,pcs,KP-1,,8991001000002| 8991001000026 |,15000,Y,Y,N,Y',
        'Minuman,KP-2,Teh,RETAIL,pcs,KP-2,,,15000,Y,Y,N,Y',
        'Minuman,KP-3,Susu,RETAIL,pcs,KP-3X,,,15000,Y,Y,N,Y',
        'Minuman,KP-4,Air,RETAIL,pcs,KP-4,,036000291452|0036000291452,15000,Y,Y,N,Y',
      ].join('\n'),
      'update',
    )
    expect(res.rows.find((r) => r.productCode === 'KP-1')!.barcodes).toEqual([
      '8991001000002',
      '8991001000026',
    ])
    expect(res.rows.find((r) => r.productCode === 'KP-2')!.barcodes).toBeNull()
    expect(res.rows.some((r) => r.productCode === 'KP-3')).toBe(false)
    expect(res.rows.some((r) => r.productCode === 'KP-4')).toBe(false)
    const codes = res.errors.map((e) => e.code)
    expect(codes).toContain('SKU_CODE_MISMATCH')
    expect(codes).toContain('DUPLICATE_BARCODE')
  })

  it('rejects more than 50 barcodes in one cell', () => {
    const many = Array.from({ length: 51 }, (_, i) => `B${i}`).join('|')
    const res = parseAndValidateCatalogCsvRows(
      [
        'category,product_code,product_name,base_uom,barcode',
        `Minuman,KP-9,Kopi,pcs,${many}`,
      ].join('\n'),
      'update',
    )
    expect(res.errors.map((e) => e.code)).toContain('BARCODE_LIMIT')
  })

  it('rejects Indonesian CSV headers (EC-154)', () => {
    expect(() =>
      parseAndValidateCatalogCsvRows(
        ['kategori,kode_produk,nama_produk,uom_dasar', 'Minuman,KP-1,Kopi,pcs'].join('\n'),
        'update',
      ),
    ).toThrow(/MISSING_HEADER.*category/)
  })

  it('validates sellable values, rejects sellable=N for MENU_FNB, and maps type change keys', () => {
    const header =
      'category,product_code,product_name,type,base_uom,sku_code,variant_label,barcode,default_price,taxable,track_stock,open_price,active,sellable'
    const res = parseAndValidateCatalogCsvRows(
      [
        header,
        'Minuman,RET-1,Gula,RETAIL,pcs,RET-1,,,5000,Y,Y,N,Y,N',
        'Minuman,RET-BAD,Teh,RETAIL,pcs,RET-BAD,,,5000,Y,Y,N,Y,X',
        'Minuman,MENU-BAD,Latte,MENU_FNB,pcs,MENU-BAD,,,15000,Y,N,N,Y,N',
      ].join('\n'),
      'update',
    )
    expect(res.rows.map((r) => r.productCode)).toEqual(['RET-1'])
    expect(res.rows[0]!.isSellable).toBe(false)
    expect(res.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ row: 3, column: 'sellable', code: 'INVALID_FORMAT' }),
        expect.objectContaining({ row: 4, column: 'sellable', code: 'SELLABLE_RETAIL_ONLY' }),
      ]),
    )
    expect(importKeyForTypeChangeBlock('admin.catalog.typeChange.openBillsMore')).toBe(
      'import.error.typeChange.openBills',
    )
    expect(importKeyForTypeChangeBlock('admin.catalog.typeChange.stockNotZero')).toBe(
      'import.error.typeChange.stockNotZero',
    )
  })

  it('parses optional tax_code (PPN/PB1/empty), rejects EXEMPT, and accepts files without tax_code column', () => {
    const withCol = [
      'category,product_code,product_name,type,base_uom,sku_code,variant_label,barcode,default_price,taxable,track_stock,open_price,active,sellable,tax_code',
      'Minuman,P-PPN,Air,RETAIL,pcs,P-PPN,,,5000,Y,Y,N,Y,Y,PPN',
      'Minuman,P-PB1,Kopi,MENU_FNB,pcs,P-PB1,,,15000,Y,N,N,Y,Y,pb1',
      'Minuman,P-NONE,Teh,RETAIL,pcs,P-NONE,,,5000,Y,Y,N,Y,Y,',
      'Minuman,P-BAD,Susu,RETAIL,pcs,P-BAD,,,5000,Y,Y,N,Y,Y,EXEMPT',
    ].join('\n')
    const res = parseAndValidateCatalogCsvRows(withCol, 'add')
    expect(res.rows.map((r) => [r.productCode, r.taxCode])).toEqual([
      ['P-PPN', 'PPN'],
      ['P-PB1', 'PB1'],
      ['P-NONE', null],
    ])
    expect(res.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ row: 5, column: 'tax_code', code: 'INVALID_FORMAT' }),
      ]),
    )

    const withoutCol = [
      'category,product_code,product_name,type,base_uom,sku_code,variant_label,barcode,default_price,taxable,track_stock,open_price,active,sellable',
      'Minuman,P-OLD,Air,RETAIL,pcs,P-OLD,,,5000,Y,Y,N,Y,Y',
    ].join('\n')
    const legacy = parseAndValidateCatalogCsvRows(withoutCol, 'add')
    expect(legacy.errors).toEqual([])
    expect(legacy.rows[0]!.taxCode).toBeNull()
  })

  it('sends the line of an unreadable character to the screen', () => {
    let caught: unknown
    try {
      parseAndValidateCatalogCsvRows(
        'category,product_code,product_name,base_uom\nMinuman,KP-1,Caf\uFFFD,pcs',
        'add',
      )
    } catch (err) {
      caught = err
    }
    expect(caught).toMatchObject({ message: 'admin.import.notUtf8', meta: { params: { line: '2' } } })
  })

  it('rejects scientific notation once per cell, without other format errors', () => {
    const res = parseAndValidateCatalogCsvRows(
      [
        'category,product_code,product_name,base_uom,sku_code,barcode',
        'Minuman,KP-1,Kopi,pcs,,4E+11',
        'Minuman,KP-2,Teh,pcs,,"4,0E+11"',
        'Minuman,4E+11,Susu,pcs,,',
        'Minuman,,Roti,pcs,4.00123E+12,',
      ].join('\n'),
      'add',
    )

    expect(res.rows).toHaveLength(0)
    expect(res.errors.map((e) => [e.row, e.column, e.messageKey])).toEqual([
      [2, 'barcode', 'import.error.scientificNotation'],
      [3, 'barcode', 'import.error.scientificNotation'],
      [4, 'product_code', 'import.error.scientificNotation'],
      [5, 'sku_code', 'import.error.scientificNotation'],
    ])
  })
})
