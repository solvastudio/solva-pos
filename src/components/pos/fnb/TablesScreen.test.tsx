// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui/Toast'
import { changeLocale } from '~/i18n'
import type { BootResult } from '~/pos/boot/boot'
import { TablesScreen } from './TablesScreen'

vi.mock('~/components/pos/shell/use-pos-shell-actions', () => ({
  usePosShellActions: () => ({
    db: {},
    device: { device_id: 'd', outlet_id: 'o' },
    sessionStaff: { staffId: 's' },
    openShift: null,
    outlet: null,
    navigate: vi.fn(),
  }),
}))
vi.mock('~/pos/hooks/use-unit-inactive', () => ({ useUnitInactive: () => false }))
vi.mock('~/pos/session/permissions', () => ({ can: () => true }))
vi.mock('~/pos/hooks/use-tables-and-bills', () => ({
  useTablesAndBills: () => ({
    tables: [{ id: 't1', code: 'M01', area: null, capacity: 4 }],
    localBills: [],
    snapshots: [],
    loaded: true,
  }),
}))
vi.mock('~/pos/data/bill.repo', async (original) => ({
  ...(await original<typeof import('~/pos/data/bill.repo')>()),
  openBill: vi.fn(() => Promise.reject(new Error('disk gone'))),
}))

beforeEach(async () => {
  await changeLocale('id-ID')
})
afterEach(cleanup)

describe('TablesScreen', () => {
  it('says so when a bill cannot be opened, and keeps what was typed', async () => {
    const user = userEvent.setup()
    render(
      <ToastProvider>
        <TablesScreen tenant="toko" bootResult={{} as BootResult} />
      </ToastProvider>,
    )

    await user.click(screen.getByText('M01'))
    await user.type(document.getElementById('open-bill-cust-name')!, 'Budi')
    await user.click(screen.getByRole('button', { name: /buka bill/i }))

    expect(await screen.findByText('Aksi gagal disimpan. Coba lagi.')).toBeTruthy()
    expect(screen.getByDisplayValue('Budi')).toBeTruthy()
  })
})
