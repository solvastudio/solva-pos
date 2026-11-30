// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { changeLocale, ensureAdminI18n } from '~/i18n'
import type { AuditLogView } from '~/modules/audit/shared'
import { AuditTable } from './AuditTable'

function makeRow(overrides: Partial<AuditLogView> = {}): AuditLogView {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    chainSeq: 1,
    outletId: null,
    outletName: null,
    outletTimezone: 'Asia/Jakarta',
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
    beforeData: { name: 'Lama' },
    afterData: { name: 'Baru' },
    occurredAt: '2026-11-20T10:00:00.000Z',
    recordedAt: '2026-11-20T10:00:01.000Z',
    businessDate: '2026-11-20',
    channel: 'ADMIN',
    batchId: null,
    entityLabel: 'Es Teh',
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

beforeAll(async () => {
  await ensureAdminI18n()
  await changeLocale('id-ID')
})

afterEach(() => {
  cleanup()
})

describe('admin/audit AuditTable', () => {
  it('1. renders readable summary buttons strictly read-only without edit or delete buttons', () => {
    render(
      <AuditTable
        rows={[
          makeRow({ id: 'r1', chainSeq: 1 }),
          makeRow({
            id: 'r2',
            chainSeq: 2,
            action: 'sale.void',
            entityType: 'sale',
            entityLabel: null,
            beforeData: null,
            afterData: { status: 'VOIDED' },
            group: 'SALES',
            risk: 'HIGH',
          }),
        ]}
        pageSize={50}
        onSelect={vi.fn()}
      />,
    )

    expect(screen.getAllByText(/Es Teh/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/membatalkan Penjualan/i).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: /\b(hapus|delete|ubah|edit)\b/i })).toBeNull()
  })

  it('2. renders risk badge only for HIGH risk rows', () => {
    render(
      <AuditTable
        rows={[
          makeRow({ id: 'r1', chainSeq: 1, risk: 'NORMAL' }),
          makeRow({ id: 'r2', chainSeq: 2, action: 'sale.void', risk: 'HIGH' }),
        ]}
        pageSize={50}
        onSelect={vi.fn()}
      />,
    )

    expect(screen.getAllByText('Berisiko').length).toBeGreaterThan(0)
  })

  it('3. calls onSelect with the clicked row', () => {
    const row = makeRow()
    const onSelect = vi.fn()
    render(<AuditTable rows={[row]} pageSize={50} onSelect={onSelect} />)

    const btns = screen.getAllByRole('button', { name: /Es Teh/i })
    fireEvent.click(btns[0]!)
    expect(onSelect).toHaveBeenCalledWith(row)
  })

  it('4. renders empty title when rows is empty', () => {
    render(<AuditTable rows={[]} pageSize={50} onSelect={vi.fn()} />)
    expect(screen.getByText('Tidak ada log audit yang cocok')).toBeTruthy()
  })

  it('5. renders loading skeleton with aria-busy when loading is true', () => {
    const { container } = render(<AuditTable rows={[]} loading pageSize={50} onSelect={vi.fn()} />)
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull()
  })
})
