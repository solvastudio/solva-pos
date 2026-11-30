import { describe, expect, it } from 'vitest'
import { buildEntityChangeEntry, type AuditEntitySpec } from './entity-change'

interface SampleRow {
  id: string
  productId?: string
  name: string
  secret?: string
  extra?: string
}

const sampleSpec: AuditEntitySpec<SampleRow> = {
  entityType: 'product',
  fields: ['name'],
  id: (r) => r.id,
  label: (r) => r.name,
  snapshot: (r) => ({
    name: r.name,
    ...(r.extra !== undefined ? { extra: r.extra } : {}),
  }),
  root: (r) => (r.productId ? { type: 'product', id: r.productId } : null),
}

describe('audit/server entity-change', () => {
  it('builds a created entry with full afterData and entityLabel', () => {
    const entry = buildEntityChangeEntry(sampleSpec, {
      verb: 'created',
      before: null,
      after: { id: 'p1', name: '  Es Teh  ', secret: 'hidden' },
      actorUserId: 'u1',
      occurredAt: '2026-11-29T10:00:00.000Z',
    })
    expect(entry).toMatchObject({
      action: 'product.created',
      entityType: 'product',
      entityId: 'p1',
      entityLabel: '  Es Teh  ',
      beforeData: null,
      afterData: { name: '  Es Teh  ' },
      rootEntityType: null,
      rootEntityId: null,
    })
  })

  it('returns null when update changes nothing', () => {
    const entry = buildEntityChangeEntry(sampleSpec, {
      verb: 'updated',
      before: { id: 'p1', name: 'Es Teh', secret: 'a' },
      after: { id: 'p1', name: 'Es Teh', secret: 'b' },
      actorUserId: 'u1',
      occurredAt: '2026-11-29T10:00:00.000Z',
    })
    expect(entry).toBeNull()
  })

  it('includes only changed whitelisted fields on update and maps root', () => {
    const entry = buildEntityChangeEntry(sampleSpec, {
      verb: 'updated',
      before: { id: 's1', productId: 'p1', name: 'Lama' },
      after: { id: 's1', productId: 'p1', name: 'Baru' },
      actorUserId: 'u1',
      occurredAt: '2026-11-29T10:00:00.000Z',
    })
    expect(entry).toMatchObject({
      action: 'product.updated',
      beforeData: { name: 'Lama' },
      afterData: { name: 'Baru' },
      rootEntityType: 'product',
      rootEntityId: 'p1',
    })
  })

  it('builds a deleted entry with full beforeData and null afterData', () => {
    const entry = buildEntityChangeEntry(sampleSpec, {
      verb: 'deleted',
      before: { id: 'p1', name: 'Es Teh' },
      after: null,
      actorUserId: 'u1',
      occurredAt: '2026-11-29T10:00:00.000Z',
    })
    expect(entry).toMatchObject({
      action: 'product.deleted',
      beforeData: { name: 'Es Teh' },
      afterData: null,
    })
  })

  it('throws RangeError when snapshot contains a non-whitelisted key', () => {
    expect(() =>
      buildEntityChangeEntry(sampleSpec, {
        verb: 'created',
        before: null,
        after: { id: 'p1', name: 'Es Teh', extra: 'not-allowed' },
        actorUserId: 'u1',
        occurredAt: '2026-11-29T10:00:00.000Z',
      }),
    ).toThrow(RangeError)
  })
})
