import { describe, expect, it } from 'vitest'
import { RESERVED_OUTLET_NAMES } from '~/modules/identity/shared'
import {
  AVAILABILITY_CSV_FIXED_COLUMNS,
  ERROR_FILE_EXTRA_COLUMNS,
  PRICE_CSV_FIXED_COLUMNS,
} from './csv-columns'

describe('catalog CSV columns', () => {
  it('reserves every fixed matrix and error-file column name for outlets (BR-TNT-005)', () => {
    const fixed = new Set<string>([
      ...PRICE_CSV_FIXED_COLUMNS,
      ...AVAILABILITY_CSV_FIXED_COLUMNS,
      ...ERROR_FILE_EXTRA_COLUMNS,
    ])
    expect(new Set(RESERVED_OUTLET_NAMES)).toEqual(fixed)
  })
})
