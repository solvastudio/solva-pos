// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { SuppliersTab } from './SuppliersTab'

const { listSuppliersMock, saveSupplierMock, deleteSupplierMock } = vi.hoisted(() => ({
  listSuppliersMock: vi.fn(async () => [] as unknown[]),
  saveSupplierMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { id: 'sup-new' } })),
  deleteSupplierMock: vi.fn(async () => ({ ok: true as const, data: undefined })),
}))

vi.mock('~/hooks/use-current-tenant', () => ({
  useCurrentTenant: () => ({ tenantId: 't1', slug: 'acme', name: 'Acme', basePath: '/acme' }),
}))
vi.mock('~/functions/inventory/stock-read.fn', () => ({ listSuppliersFn: listSuppliersMock }))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  saveSupplierFn: saveSupplierMock,
  deleteSupplierFn: deleteSupplierMock,
}))

function renderTab() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <SuppliersTab canManage={true} />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  saveSupplierMock.mockClear()
  deleteSupplierMock.mockClear()
  listSuppliersMock.mockResolvedValue([
    { id: 'sup-sys', name: 'Umum', contact: null, active: true, isSystem: true, isPkp: false },
    { id: 'sup-pkp', name: 'PT Sumber Jaya', contact: '0811', active: true, isSystem: false, isPkp: true },
  ])
  await changeLocale('id-ID')
})

afterEach(async () => {
  cleanup()
  await changeLocale('en-US')
})

describe('SuppliersTab', () => {
  it('saves a PKP supplier, shows PKP chip, and keeps system supplier non-PKP on edit', async () => {
    const user = userEvent.setup()
    renderTab()

    expect((await screen.findAllByText('PT Sumber Jaya')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('PKP').length).toBeGreaterThan(0)

    await user.type(screen.getByLabelText('Nama supplier'), 'CV Makmur')
    await user.click(screen.getByRole('checkbox', { name: 'Supplier PKP' }))
    await user.click(screen.getByRole('button', { name: 'Tambah supplier' }))

    await vi.waitFor(() =>
      expect(saveSupplierMock).toHaveBeenCalledWith({
        data: { name: 'CV Makmur', contact: null, isPkp: true },
      }),
    )

    saveSupplierMock.mockClear()
    const editButtons = screen.getAllByRole('button', { name: 'Ubah' })
    await user.click(editButtons[0]!)

    const checkbox = screen.getByRole('checkbox', { name: 'Supplier PKP' }) as HTMLInputElement
    expect(checkbox.disabled).toBe(true)
    expect(screen.getByText('Supplier sistem selalu non-PKP.')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Simpan' }))
    await vi.waitFor(() =>
      expect(saveSupplierMock).toHaveBeenCalledWith({
        data: { id: 'sup-sys', name: 'Umum', contact: null, isPkp: false },
      }),
    )
  })
})
