import { describe, expect, it } from 'vitest'
import { parseAndValidateCatalogCsvRows } from './catalog-csv'

describe('catalog-import row validation', () => {
  it('validates fields and maps all structural row error codes cleanly', () => {
    const csv = [
      'category,product_code,product_name,type,base_uom,sku_code,variant_label,barcode,default_price,taxable,track_stock,open_price,active',
      'Minuman > Kopi,KP-1,Kopi Susu,RETAIL,pcs,KP-1,,899001,15000,Y,Y,N,Y',
      ',BAD CODE!,Missing Cat,INVALID,P$C,,Reg,,abc,MAYBE,X,Z,?',
      'A > B > C,KP-2,Depth 3,RETAIL,pcs,KP-2,,, -5,Y,Y,N,Y',
    ].join('\n')

    const res = parseAndValidateCatalogCsvRows(csv)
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
    )
    expect(res.errors.map((e) => e.code)).toContain('BARCODE_LIMIT')
  })

  it('rejects Indonesian CSV headers (EC-154)', () => {
    expect(() =>
      parseAndValidateCatalogCsvRows(
        ['kategori,kode_produk,nama_produk,uom_dasar', 'Minuman,KP-1,Kopi,pcs'].join('\n'),
      ),
    ).toThrow(/MISSING_HEADER.*category/)
  })
})
