import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import type { AuditLogView } from '~/modules/audit/shared'
import { actorLabel, diffRows, entryLabel, formatAuditValue, legacyLabel } from './audit-format'

const tFake = ((key: string | string[], opts?: { defaultValue?: string }) => {
  const k = Array.isArray(key) ? key[0]! : key
  if (k === 'admin.audit.value.yes') return 'Ya'
  if (k === 'admin.audit.value.no') return 'Tidak'
  if (k === 'admin.audit.value.empty') return '-'
  return opts?.defaultValue ?? k
}) as unknown as TFunction

function makeRow(overrides: Partial<AuditLogView> = {}): AuditLogView {
  return {
    id: 'id-1',
    chainSeq: 1,
    outletId: null,
    outletName: null,
    outletTimezone: null,
    registerId: null,
    deviceId: null,
    actorUserId: 'u-1',
    actorName: 'Juliya',
    approverUserId: null,
    approverName: null,
    action: 'product.updated',
    entityType: 'product',
    entityId: 'p-1',
    beforeData: null,
    afterData: null,
    reasonCode: null,
    reasonText: null,
    occurredAt: '2026-11-29T10:00:00.000Z',
    recordedAt: '2026-11-29T10:00:00.000Z',
    businessDate: null,
    channel: 'ADMIN',
    batchId: null,
    entityLabel: null,
    rootEntityType: null,
    rootEntityId: null,
    ipTrunc: null,
    uaFamily: null,
    actorKind: 'USER',
    group: 'CATALOG',
    risk: 'NORMAL',
    ...overrides,
  }
}

describe('admin/audit audit-format', () => {
  it('1-7. formats money, negatives, booleans, nulls, enums, strings, and truncated objects', () => {
    expect(formatAuditValue(tFake, 'id-ID', 'price', 5000)).toBe('Rp5.000')
    expect(formatAuditValue(tFake, 'id-ID', 'variance', -95000)).toBe('−Rp95.000')
    expect(formatAuditValue(tFake, 'id-ID', 'isActive', true)).toBe('Ya')
    expect(formatAuditValue(tFake, 'id-ID', 'isActive', false)).toBe('Tidak')
    expect(formatAuditValue(tFake, 'id-ID', 'barcode', null)).toBe('-')
    expect(formatAuditValue(tFake, 'id-ID', 'status', 'AVAILABLE')).toBe('AVAILABLE')
    expect(formatAuditValue(tFake, 'id-ID', 'name', 'Es Teh')).toBe('Es Teh')

    const longObj = { text: 'x'.repeat(200) }
    const formatted = formatAuditValue(tFake, 'id-ID', 'meta', longObj)
    expect(formatted.length).toBeLessThanOrEqual(160)
    expect(formatted.endsWith('...')).toBe(true)
  })

  it('8-9. resolves legacyLabel and prioritizes entityLabel', () => {
    expect(legacyLabel(makeRow({ afterData: { name: 'Kopi', email: 'a@b.c' } }))).toBe('Kopi')
    expect(legacyLabel(makeRow({ beforeData: { email: 'a@b.c' } }))).toBe('a@b.c')
    expect(
      entryLabel(makeRow({ entityLabel: 'Es Teh', afterData: { name: 'Lain' } })),
    ).toBe('Es Teh')
  })

  it('10. splits scalar and list diffs cleanly', () => {
    const res = diffRows(
      makeRow({
        beforeData: { a: 1 },
        afterData: { a: 2, lines: { added: [], removed: [], changed: [] } },
      }),
    )
    expect(res.simple).toEqual([{ key: 'a', before: 1, after: 2 }])
    expect(res.lists).toEqual([{ key: 'lines', diff: { added: [], removed: [], changed: [] } }])
  })

  it('11. formats actorLabel by actorKind', () => {
    expect(actorLabel(tFake, makeRow({ actorKind: 'PLATFORM' }))).toBe('admin.audit.actor.platform')
    expect(actorLabel(tFake, makeRow({ actorKind: 'SYSTEM' }))).toBe('admin.audit.actor.system')
    expect(actorLabel(tFake, makeRow({ actorKind: 'USER', actorName: null }))).toBe(
      'admin.audit.actor.unknown',
    )
  })
})
