import { describe, expect, it } from 'vitest'
import { CSV_MAX_DATA_ROWS, CsvImportError, parseCsv, readRawCell } from './parse-csv'

const TEST_ALIASES = {
  kode_produk: 'kode_produk',
  product_code: 'kode_produk',
  nama_produk: 'nama_produk',
  catatan: 'catatan',
} as const

describe('parse-csv', () => {
  it('skips delimiter-only and whitespace-only rows written by spreadsheet apps', () => {
    const raw = 'product_code,nama_produk\r\nKP-1,Kopi\r\n,\r\n , \r\n\r\nKP-2,Teh\r\n,,\r\n'

    const parsed = parseCsv(raw, { aliases: TEST_ALIASES })

    expect(parsed.rows.map((r) => r.cells.kode_produk)).toEqual(['KP-1', 'KP-2'])
  })

  it('handles UTF-8 BOM, semicolon delimiters, nested quotes, CRLF, and multiline quoted cells', () => {
    const raw =
      '\uFEFFproduct_code;nama_produk;catatan;extra_col\r\n' +
      '"KP-1";"Kopi ""Spesial""";"Line 1\nLine 2";ignored\r\n' +
      '"KP-2";Teh;"Plain";ignored2\r\n'

    const parsed = parseCsv(raw, {
      aliases: TEST_ALIASES,
      requiredColumns: ['kode_produk', 'nama_produk'],
    })

    expect(parsed.delimiter).toBe(';')
    expect(parsed.warnings).toEqual(['Unknown column ignored: "extra_col"'])
    expect(parsed.unmappedColumns).toEqual([{ index: 3, header: 'extra_col' }])
    expect(parsed.rows).toHaveLength(2)
    expect(parsed.rows[0]).toEqual({
      rowNumber: 2,
      cells: {
        kode_produk: 'KP-1',
        nama_produk: 'Kopi "Spesial"',
        catatan: 'Line 1\nLine 2',
      },
      raw: ['KP-1', 'Kopi "Spesial"', 'Line 1\nLine 2', 'ignored'],
    })
    expect(parsed.rows[1]).toEqual({
      rowNumber: 3,
      cells: {
        kode_produk: 'KP-2',
        nama_produk: 'Teh',
        catatan: 'Plain',
      },
      raw: ['KP-2', 'Teh', 'Plain', 'ignored2'],
    })
  })

  it('rejects files exceeding row, size, column, or cell limits with LIMIT_EXCEEDED', () => {
    const tooManyRows = ['kode_produk,nama_produk']
    for (let i = 1; i <= CSV_MAX_DATA_ROWS + 1; i += 1) {
      tooManyRows.push(`P-${i},Product ${i}`)
    }
    expect(() =>
      parseCsv(tooManyRows.join('\n'), {
        aliases: TEST_ALIASES,
        requiredColumns: ['kode_produk', 'nama_produk'],
      }),
    ).toThrowError(
      new CsvImportError('LIMIT_EXCEEDED', `Row count exceeds maximum ${CSV_MAX_DATA_ROWS} data rows`),
    )

    const longCell = 'x'.repeat(501)
    expect(() =>
      parseCsv(`kode_produk,nama_produk\nP-1,${longCell}`, {
        aliases: TEST_ALIASES,
        requiredColumns: ['kode_produk', 'nama_produk'],
      }),
    ).toThrowError(CsvImportError)

    expect(() =>
      parseCsv('kode_produk,nama_produk\nP-1', {
        aliases: TEST_ALIASES,
        requiredColumns: ['kode_produk', 'nama_produk'],
        maxBytes: 10,
      }),
    ).toThrowError(CsvImportError)
  })

  it('throws MISSING_HEADER when required canonical columns are absent and INVALID_CSV on unclosed quotes', () => {
    expect(() =>
      parseCsv('kode_produk,other\nP-1,foo', {
        aliases: TEST_ALIASES,
        requiredColumns: ['kode_produk', 'nama_produk'],
      }),
    ).toThrowError(CsvImportError)

    expect(() =>
      parseCsv('kode_produk,nama_produk\nP-1,"unclosed', {
        aliases: TEST_ALIASES,
        requiredColumns: ['kode_produk', 'nama_produk'],
      }),
    ).toThrowError(CsvImportError)
  })

  it('returns unmappedColumns without warnings when warnUnknownHeaders is false and reads raw cells safely', () => {
    const parsed = parseCsv("sku_code,Kuta,Ubud\nA-1,'=1+1,2000", {
      aliases: { sku_code: 'sku_code' },
      requiredColumns: ['sku_code'],
      warnUnknownHeaders: false,
    })

    expect(parsed.warnings).toEqual([])
    expect(parsed.unmappedColumns).toEqual([
      { index: 1, header: 'Kuta' },
      { index: 2, header: 'Ubud' },
    ])
    expect(readRawCell(parsed.rows[0]!.raw, 1)).toBe('=1+1')
    expect(readRawCell(parsed.rows[0]!.raw, 2)).toBe('2000')
  })

  it('pads missing trailing raw cells with empty strings and unwraps formula-escaped headers', () => {
    const parsed = parseCsv("a,'=Kuta,c\n1,2", {
      aliases: { a: 'a', c: 'c' },
      requiredColumns: ['a'],
      warnUnknownHeaders: false,
    })

    expect(parsed.unmappedColumns).toEqual([{ index: 1, header: '=Kuta' }])
    expect(parsed.rows[0]!.raw).toEqual(['1', '2', ''])
    expect(readRawCell(parsed.rows[0]!.raw, 2)).toBe('')
  })

  it('rejects a file that was not read as UTF-8', () => {
    let caught: unknown
    try {
      parseCsv('kode_produk,nama_produk\nP-1,Caf\uFFFD', { aliases: TEST_ALIASES })
    } catch (err) {
      caught = err
    }
    expect(caught).toMatchObject({ code: 'INVALID_ENCODING', params: { line: '2' } })
  })
})
