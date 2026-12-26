// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { SuppliersListPage } from './SuppliersListPage'

const { listSuppliersMock, deleteSupplierMock } = vi.hoisted(() => ({
  listSuppliersMock: vi.fn(async () => [] as unknown[]),
  deleteSupplierMock: vi.fn(async () => ({ ok: true as const, data: undefined })),
}))

vi.mock('~/functions/inventory/stock-read.fn', () => ({ listSuppliersFn: listSuppliersMock }))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  deleteSupplierFn: deleteSupplierMock,
}))

async function renderPage(canManage = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <SuppliersListPage canManage={canManage} />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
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

describe('SuppliersListPage', () => {
  it('displays PKP chip, edit/new links when canManage is true, and omits Delete for system supplier', async () => {
    await renderPage(true)

    expect((await screen.findAllByText('PT Sumber Jaya')).length).toBeGreaterThan(0)
    expect(screen.getByRole('heading', { level: 1, name: 'Supplier' })).toBeTruthy()
    expect(screen.getAllByText('PKP').length).toBeGreaterThan(0)

    const addLink = screen.getByRole('link', { name: 'Tambah supplier' }) as HTMLAnchorElement
    expect(addLink.getAttribute('href')).toContain('/acme/admin/stock/documents/suppliers/new')

    const editLinks = screen.getAllByRole('link', { name: 'Ubah' }) as HTMLAnchorElement[]
    expect(editLinks.some((l) => l.getAttribute('href')?.includes('/acme/admin/stock/documents/suppliers/sup-sys/edit'))).toBe(true)
    expect(editLinks.some((l) => l.getAttribute('href')?.includes('/acme/admin/stock/documents/suppliers/sup-pkp/edit'))).toBe(true)

    // System supplier has no Hapus button; only PT Sumber Jaya has one (per table/card layout).
    const deleteBtns = screen.getAllByRole('button', { name: 'Hapus' })
    expect(deleteBtns.length).toBe(screen.getAllByText('PT Sumber Jaya').length)
  })

  it('hides add and edit links when canManage is false', async () => {
    await renderPage(false)
    expect((await screen.findAllByText('PT Sumber Jaya')).length).toBeGreaterThan(0)
    expect(screen.queryByRole('link', { name: 'Tambah supplier' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Ubah' })).toBeNull()
  })
})
