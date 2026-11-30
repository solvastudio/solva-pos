import { describe, expect, it } from 'vitest'
import { auditCsvFieldRecords } from './csv'

describe('audit/domain/csv', () => {
  it('splits a creation snapshot into one record per field with empty before', () => {
    expect(auditCsvFieldRecords(null, { name: 'A', price: 5 })).toEqual([
      { field: 'name', before: '', after: 'A' },
      { field: 'price', before: '', after: '5' },
    ])
  })

  it('skips unchanged fields during updates', () => {
    expect(auditCsvFieldRecords({ a: 1, b: 2 }, { a: 1, b: 3 })).toEqual([
      { field: 'b', before: '2', after: '3' },
    ])
  })

  it('returns one empty placeholder record when before and after are null', () => {
    expect(auditCsvFieldRecords(null, null)).toEqual([{ field: '', before: '', after: '' }])
  })

  it('flattens structured list diffs into added, removed, and changed records', () => {
    expect(
      auditCsvFieldRecords(null, {
        lines: {
          added: [{ id: '1', label: 'Susu' }],
          removed: [{ id: '2', label: 'Gula' }],
          changed: [{ id: '3', label: 'Kopi', before: { qty: '10' }, after: { qty: '12' } }],
        },
      }),
    ).toEqual([
      { field: 'lines.added', before: '', after: 'Susu' },
      { field: 'lines.removed', before: 'Gula', after: '' },
      {
        field: 'lines.changed',
        before: 'Kopi: {"qty":"10"}',
        after: 'Kopi: {"qty":"12"}',
      },
    ])
  })

  it('serializes nested objects as JSON strings', () => {
    expect(auditCsvFieldRecords(null, { meta: { k: 'v' } })).toEqual([
      { field: 'meta', before: '', after: '{"k":"v"}' },
    ])
  })
})
