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
})
