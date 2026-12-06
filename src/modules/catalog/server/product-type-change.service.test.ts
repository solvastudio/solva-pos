import { describe, expect, it } from 'vitest'
import { buildBlock } from './product-type-change.service'

describe('modules/catalog/server/product-type-change.service', () => {
  it('formats blocks without More up to 5 items and with More above 5', () => {
    expect(buildBlock('admin.catalog.typeChange.openBills', ['A', 'B'])).toEqual({
      key: 'admin.catalog.typeChange.openBills',
      params: { count: '2', items: 'A, B', more: '0' },
    })

    expect(
      buildBlock('admin.catalog.typeChange.pendingDocs', ['1', '2', '3', '4', '5', '6', '7']),
    ).toEqual({
      key: 'admin.catalog.typeChange.pendingDocsMore',
      params: { count: '7', items: '1, 2, 3, 4, 5', more: '2' },
    })
  })
})
