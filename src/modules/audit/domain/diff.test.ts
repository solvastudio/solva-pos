import { describe, expect, it } from 'vitest'
import { computeAuditDiff } from './diff'

describe('audit/domain diff', () => {
  it('1. returns full after snapshot on created', () => {
    expect(
      computeAuditDiff({
        verb: 'created',
        before: null,
        after: { name: 'A', price: 5 },
      }),
    ).toEqual({
      before: null,
      after: { name: 'A', price: 5 },
      changedKeys: ['name', 'price'],
    })
  })

  it('2. returns full before snapshot on deleted', () => {
    expect(
      computeAuditDiff({
        verb: 'deleted',
        before: { name: 'A' },
        after: null,
      }),
    ).toEqual({
      before: { name: 'A' },
      after: null,
      changedKeys: ['name'],
    })
  })

  it('3. returns null on no-op update', () => {
    expect(
      computeAuditDiff({
        verb: 'updated',
        before: { name: 'A', tax: true },
        after: { name: 'A', tax: true },
      }),
    ).toBeNull()
  })

  it('4. includes only changed scalar fields on update', () => {
    expect(
      computeAuditDiff({
        verb: 'updated',
        before: { name: 'A', tax: true },
        after: { name: 'B', tax: true },
      }),
    ).toEqual({
      before: { name: 'A' },
      after: { name: 'B' },
      changedKeys: ['name'],
    })
  })

  it('5. treats missing key and null as equal', () => {
    expect(
      computeAuditDiff({
        verb: 'updated',
        before: { note: null },
        after: {},
      }),
    ).toBeNull()
  })

  it('6. treats nested objects with different key order as equal', () => {
    expect(
      computeAuditDiff({
        verb: 'updated',
        before: { meta: { a: 1, b: 2 } },
        after: { meta: { b: 2, a: 1 } },
      }),
    ).toBeNull()
  })

  it('7. diffs listKeys per member for added and changed items', () => {
    expect(
      computeAuditDiff({
        verb: 'updated',
        listKeys: ['lines'],
        before: { lines: [{ id: '1', label: 'Gula', qty: '10' }] },
        after: {
          lines: [
            { id: '1', label: 'Gula', qty: '12' },
            { id: '2', label: 'Susu', qty: '5' },
          ],
        },
      }),
    ).toEqual({
      before: null,
      after: {
        lines: {
          added: [{ id: '2', label: 'Susu', qty: '5' }],
          removed: [],
          changed: [{ id: '1', label: 'Gula', before: { qty: '10' }, after: { qty: '12' } }],
        },
      },
      changedKeys: ['lines'],
    })
  })

  it('8. records removed list members', () => {
    expect(
      computeAuditDiff({
        verb: 'updated',
        listKeys: ['lines'],
        before: { lines: [{ id: '1', label: 'Gula', qty: '10' }] },
        after: { lines: [] },
      }),
    ).toEqual({
      before: null,
      after: {
        lines: {
          added: [],
          removed: [{ id: '1', label: 'Gula', qty: '10' }],
          changed: [],
        },
      },
      changedKeys: ['lines'],
    })
  })

  it('9. returns null when list is unchanged', () => {
    expect(
      computeAuditDiff({
        verb: 'updated',
        listKeys: ['lines'],
        before: { lines: [{ id: '1', label: 'Gula', qty: '10' }] },
        after: { lines: [{ id: '1', label: 'Gula', qty: '10' }] },
      }),
    ).toBeNull()
  })

  it('10. throws RangeError when updated lacks before', () => {
    expect(() =>
      computeAuditDiff({
        verb: 'updated',
        before: null,
        after: { name: 'A' },
      }),
    ).toThrow(RangeError)
  })

  it('11. throws RangeError when created lacks after', () => {
    expect(() =>
      computeAuditDiff({
        verb: 'created',
        before: null,
        after: null,
      }),
    ).toThrow(RangeError)
  })

  it('12. combines scalar and list changes cleanly', () => {
    expect(
      computeAuditDiff({
        verb: 'updated',
        listKeys: ['lines'],
        before: { name: 'Lama', lines: [{ id: '1', label: 'Gula', qty: '10' }] },
        after: { name: 'Baru', lines: [{ id: '1', label: 'Gula', qty: '12' }] },
      }),
    ).toEqual({
      before: { name: 'Lama' },
      after: {
        name: 'Baru',
        lines: {
          added: [],
          removed: [],
          changed: [{ id: '1', label: 'Gula', before: { qty: '10' }, after: { qty: '12' } }],
        },
      },
      changedKeys: ['name', 'lines'],
    })
  })
})
