// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { changeLocale, ensureAdminI18n } from '~/i18n'
import type { AuditLogView } from '~/modules/audit/shared'
import { AuditDetailPanel } from './AuditDetailPanel'

function makeRow(overrides: Partial<AuditLogView> = {}): AuditLogView {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    chainSeq: 7,
    outletId: '22222222-2222-4222-8222-222222222222',
    outletName: 'Outlet Utama',
    outletTimezone: 'Asia/Makassar',
    registerId: null,
    deviceId: null,
    actorUserId: '33333333-3333-4333-8333-333333333333',
    actorName: 'Rina Admin',
    approverUserId: null,
    approverName: null,
    action: 'product.updated',
    entityType: 'product',
    entityId: '44444444-4444-4444-8444-444444444444',
    reasonCode: null,
    reasonText: null,
    beforeData: { name: 'A' },
    afterData: { name: 'B' },
    occurredAt: '2026-11-20T10:00:00.000Z',
    recordedAt: '2026-11-20T10:00:01.000Z',
    businessDate: '2026-11-20',
    channel: 'ADMIN',
    batchId: null,
    entityLabel: 'Produk Uji',
    rootEntityType: null,
    rootEntityId: null,
    ipTrunc: '203.0.113.0/24',
    uaFamily: 'Chrome 130',
    actorKind: 'USER',
    group: 'CATALOG',
    risk: 'NORMAL',
    ...overrides,
  }
}

beforeAll(async () => {
  await ensureAdminI18n()
  await changeLocale('id-ID')
})

afterEach(() => {
  cleanup()
})

describe('admin/audit AuditDetailPanel', () => {
  it('1. renders nothing when row is null', () => {
    render(<AuditDetailPanel row={null} onClose={vi.fn()} canViewSensitive={false} />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('2. renders dialog and field diff table for before/after changes', () => {
    render(<AuditDetailPanel row={makeRow()} onClose={vi.fn()} canViewSensitive={false} />)
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText('Nama')).toBeTruthy()
    expect(screen.getByText('A')).toBeTruthy()
    expect(screen.getByText('B')).toBeTruthy()
  })

  it('3. renders structured list diffs', () => {
    render(
      <AuditDetailPanel
        row={makeRow({
          beforeData: null,
          afterData: {
            lines: { added: [{ id: '1', label: 'Susu' }], removed: [], changed: [] },
          },
        })}
        onClose={vi.fn()}
        canViewSensitive={false}
      />,
    )
    expect(screen.getByText('Ditambah: Susu')).toBeTruthy()
  })

  it('4 & 5. hides sensitive info unless canViewSensitive is true', () => {
    const r = makeRow()
    const hidden = render(<AuditDetailPanel row={r} onClose={vi.fn()} canViewSensitive={false} />)
    expect(screen.queryByText('203.0.113.0/24')).toBeNull()
    expect(screen.queryByText('Data mentah')).toBeNull()
    hidden.unmount()

    render(<AuditDetailPanel row={r} onClose={vi.fn()} canViewSensitive={true} />)
    expect(screen.getByText('203.0.113.0/24')).toBeTruthy()
    expect(screen.getByText('Chrome 130')).toBeTruthy()
    expect(screen.getByText('Data mentah')).toBeTruthy()
  })

  it('6. displays outlet local time and businessDate', () => {
    render(<AuditDetailPanel row={makeRow()} onClose={vi.fn()} canViewSensitive={false} />)
    expect(screen.getByText('Waktu outlet')).toBeTruthy()
    expect(screen.getByText('2026-11-20')).toBeTruthy()
  })

  it('7. invokes onClose when close button is clicked', () => {
    const onClose = vi.fn()
    render(<AuditDetailPanel row={makeRow()} onClose={onClose} canViewSensitive={false} />)
    fireEvent.click(screen.getByRole('button', { name: /tutup|close/i }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
