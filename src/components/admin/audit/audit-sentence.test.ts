import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import idAdmin from '~/i18n/locales/id.admin.json'
import type { AuditLogView } from '~/modules/audit/shared'
import { describeAuditEntry } from './audit-sentence'

function lookup(path: string): string | undefined {
  let cur: unknown = idAdmin
  for (const seg of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[seg]
  }
  return typeof cur === 'string' ? cur : undefined
}

const tId = ((key: string | string[], opts?: Record<string, unknown>) => {
  const keys = Array.isArray(key) ? key : [key]
  let template: string | undefined
  for (const k of keys) {
    template = lookup(k)
    if (template !== undefined) break
  }
  if (template === undefined) {
    return typeof opts?.defaultValue === 'string' ? opts.defaultValue : keys[0]!
  }
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
    opts && opts[name] !== undefined ? String(opts[name]) : '',
  )
}) as unknown as TFunction

function makeRow(overrides: Partial<AuditLogView> = {}): AuditLogView {
  return {
    id: '01a2010d-0000-7000-8000-000000000001',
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
    action: 'product.created',
    entityType: 'product',
    entityId: '01a2010d-0000-7000-8000-000000000002',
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

describe('admin/audit audit-sentence', () => {
  it('renders Indonesian sentences for generic, semantic, auth, and fallback rows', () => {
    expect(
      describeAuditEntry(makeRow({ action: 'product.created', entityLabel: 'Es Teh' }), tId, 'id-ID'),
    ).toBe('Juliya membuat produk Es Teh')

    expect(
      describeAuditEntry(
        makeRow({
          action: 'product.updated',
          entityLabel: 'B',
          beforeData: { name: 'A' },
          afterData: { name: 'B' },
        }),
        tId,
        'id-ID',
      ),
    ).toBe('Juliya mengubah Nama produk B: A → B')

    expect(
      describeAuditEntry(
        makeRow({
          action: 'product.updated',
          entityLabel: 'B',
          beforeData: { name: 'A', taxable: false },
          afterData: { name: 'B', taxable: true },
        }),
        tId,
        'id-ID',
      ),
    ).toBe('Juliya mengubah produk B: Nama, Kena pajak')

    expect(
      describeAuditEntry(makeRow({ action: 'product.deleted', entityLabel: 'Es Teh' }), tId, 'id-ID'),
    ).toBe('Juliya menghapus produk Es Teh')

    expect(
      describeAuditEntry(
        makeRow({
          action: 'price.changed',
          entityType: 'price_entry',
          entityLabel: 'Es Teh',
          beforeData: { price: 5000 },
          afterData: { price: 6000 },
        }),
        tId,
        'id-ID',
      ),
    ).toBe('Juliya mengubah harga Es Teh: Rp5.000 → Rp6.000')

    expect(
      describeAuditEntry(
        makeRow({
          action: 'price.changed',
          entityType: 'price_entry',
          entityLabel: 'Es Teh',
          beforeData: null,
          afterData: { price: 6000 },
        }),
        tId,
        'id-ID',
      ),
    ).toBe('Juliya menetapkan harga Es Teh: Rp6.000')

    expect(
      describeAuditEntry(
        makeRow({
          action: 'availability.changed',
          entityType: 'item_outlet_availability',
          entityLabel: 'Es Teh',
          afterData: { status: 'UNAVAILABLE' },
        }),
        tId,
        'id-ID',
      ),
    ).toBe('Juliya mengubah ketersediaan Es Teh: Tidak tersedia')

    expect(
      describeAuditEntry(
        makeRow({
          action: 'catalog.changed',
          entityType: 'catalog_import',
          entityLabel: 'produk.csv',
        }),
        tId,
        'id-ID',
      ),
    ).toBe('Juliya mengimpor produk.csv')

    expect(
      describeAuditEntry(
        makeRow({
          action: 'catalog.exported',
          entityType: 'catalog_export',
          afterData: { kind: 'price', rowCount: 42 },
        }),
        tId,
        'id-ID',
      ),
    ).toBe('Juliya mengekspor Harga (prices.csv), 42 baris')

    expect(
      describeAuditEntry(
        makeRow({
          action: 'sale.void',
          entityType: 'sale',
          entityLabel: null,
          entityId: '01a2010d-0000-7000-8000-000000000099',
        }),
        tId,
        'id-ID',
      ),
    ).toBe('Juliya membatalkan penjualan 01a2010d')

    expect(
      describeAuditEntry(
        makeRow({
          action: 'auth.login_failed_burst',
          entityType: 'app_user',
          entityLabel: 'Arya',
          actorUserId: null,
          actorName: null,
          afterData: { failures: 5 },
        }),
        tId,
        'id-ID',
      ),
    ).toBe('5 kali gagal masuk untuk Arya')

    expect(
      describeAuditEntry(
        makeRow({
          action: 'tenant.created',
          entityType: 'tenant',
          actorKind: 'PLATFORM',
          actorUserId: null,
          actorName: null,
          entityLabel: null,
          entityId: null,
          beforeData: null,
          afterData: null,
        }),
        tId,
        'id-ID',
      ),
    ).toBe('Tim Solva: Tenant dibuat')

    expect(
      describeAuditEntry(
        makeRow({
          action: 'outlet.changed',
          entityType: 'outlet',
          afterData: { name: 'Barito' },
        }),
        tId,
        'id-ID',
      ),
    ).toBe('Juliya: Perubahan pengaturan outlet — Barito')

    expect(
      describeAuditEntry(
        makeRow({
          action: 'shift.variance',
          entityType: 'shift',
          actorName: 'Ari',
          afterData: { variance: -95000 },
        }),
        tId,
        'id-ID',
      ),
    ).toBe('Ari: selisih kas shift −Rp95.000')
  })
})
