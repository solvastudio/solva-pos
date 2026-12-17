import { describe, expect, it } from 'vitest'
import { buildErrorFileCsv } from './import-error-file'

describe('buildErrorFileCsv (BR-CAT-037 item 9)', () => {
  it('joins multiple errors per row with "; " and preserves quoted cells with commas', () => {
    const csv = buildErrorFileCsv(
      {
        headers: ['sku_code', 'product_name', 'default_price'],
        rows: [
          {
            row: 2,
            cells: ['KP-100', 'Kopi, Aren', 'bad'],
            errors: [
              { column: 'sku_code', messageKey: 'import.error.unknownSku' },
              { column: 'default_price', messageKey: 'import.error.invalidFormat' },
            ],
          },
        ],
      },
      (key) => `msg:${key}`,
    )

    const clean = csv.replace(/^\uFEFF/, '')
    const lines = clean.trim().split('\n')
    expect(lines[0]).toBe('sku_code,product_name,default_price,error_column,error_message')
    expect(lines[1]).toBe(
      'KP-100,"Kopi, Aren",bad,"sku_code; default_price","msg:import.error.unknownSku; msg:import.error.invalidFormat"',
    )
  })

  it('passes the placeholder values to the translator', () => {
    const csv = buildErrorFileCsv(
      {
        headers: ['sku_code'],
        rows: [
          {
            row: 2,
            cells: ['KP-100'],
            errors: [{ column: 'uom', messageKey: 'import.error.unitMissing', params: { unit: 'bal' } }],
          },
        ],
      },
      (key, params) => `${key}:${params?.unit ?? ''}`,
    )

    expect(csv).toContain('import.error.unitMissing:bal')
  })

  it('keeps the message cell short enough to be uploaded again', () => {
    const errors = ['barcode', 'sku_code', 'product_code', 'base_uom'].map((column, i) => ({
      column,
      messageKey: i < 3 ? 'same' : 'other',
    }))
    const message = (csv: string) => csv.trim().split('\n')[1]!.split(',')[2]!
    const file = { headers: ['sku_code'], rows: [{ row: 2, cells: ['A'], errors }] }

    expect(message(buildErrorFileCsv(file, (key) => key))).toBe('"same; other"')
    expect(message(buildErrorFileCsv(file, (key) => key.repeat(200)))).toHaveLength(500)
  })

  it('replaces the error columns of an earlier round', () => {
    const csv = buildErrorFileCsv(
      {
        headers: ['sku_code', 'error_column', 'error_message'],
        rows: [{ row: 2, cells: ['A', 'old', 'old text'], errors: [{ column: 'sku_code', messageKey: 'new' }] }],
      },
      (key) => key,
    )

    expect(csv.trim().split('\n')).toEqual(['sku_code,error_column,error_message', 'A,sku_code,new'])
  })

  it('leaves the error columns empty on a row without errors', () => {
    const csv = buildErrorFileCsv(
      { headers: ['sku_code', 'default_price'], rows: [{ row: 2, cells: ['A', '1000'], errors: [] }] },
      (key) => key,
    )

    expect(csv.trim().split('\n')[1]).toBe('A,1000,,')
  })
})
