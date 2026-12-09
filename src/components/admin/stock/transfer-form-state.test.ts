import { describe, expect, it } from 'vitest'
import { copyTransferToForm } from './transfer-form-state'

const line = { skuId: 's1', uomId: 'u1', uomCode: 'PCS', qtyInput: '5' }
const base = { fromOutletId: 'o1', toOutletId: 'o2' }

describe('copyTransferToForm', () => {
  it('copies a one-line transfer', () => {
    expect(copyTransferToForm({ ...base, lines: [line] }, new Set(['s1']))).toEqual({
      init: { fromId: 'o1', toId: 'o2', skuId: 's1', uom: { id: 'u1', code: 'PCS' }, qty: '5' },
      skippedLines: 0,
    })
  })

  it('keeps the route and skips the item when the item is no longer available', () => {
    expect(copyTransferToForm({ ...base, lines: [line] }, new Set())).toEqual({
      init: { fromId: 'o1', toId: 'o2', skuId: '', uom: null, qty: '' },
      skippedLines: 1,
    })
  })

  it('returns null unless there is exactly one line', () => {
    expect(copyTransferToForm({ ...base, lines: [] }, new Set(['s1']))).toBeNull()
    expect(copyTransferToForm({ ...base, lines: [line, { ...line, skuId: 's2' }] }, new Set(['s1', 's2']))).toBeNull()
  })
})
