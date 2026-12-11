// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TenantPathLink } from '~/components/layout/TenantLink'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { SupplierFormPage } from './SupplierFormPage'
import type { SupplierView } from './stock-doc-types'

const { saveSupplierMock } = vi.hoisted(() => ({
  saveSupplierMock: vi.fn(async (_arg?: unknown) => ({ ok: true as const, data: { id: 'sup-new' } })),
}))

vi.mock('~/functions/inventory/stock-write.fn', () => ({
  saveSupplierFn: saveSupplierMock,
}))

async function renderPage(
  props: { supplier?: SupplierView; withLeaveLink?: boolean } = {},
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <>
          {props.withLeaveLink ? <TenantPathLink path="/admin/catalog">Leave</TenantPathLink> : null}
          <SupplierFormPage supplier={props.supplier} back={undefined} />
        </>
      </ToastProvider>
    </QueryClientProvider>,
    { url: '/acme/admin/stock/documents/suppliers/new' },
  )
}

beforeEach(async () => {
  saveSupplierMock.mockClear()
  await changeLocale('id-ID')
})

afterEach(async () => {
  cleanup()
  await changeLocale('en-US')
})

describe('SupplierFormPage', () => {
  it('saves a PKP supplier and returns to the suppliers list without triggering unsaved-changes dialog', async () => {
    const user = userEvent.setup()
    const { router } = await renderPage()

    await user.type(screen.getByLabelText('Nama supplier'), 'CV Makmur')
    await user.click(screen.getByRole('checkbox', { name: 'Supplier PKP' }))
    await user.click(screen.getByRole('button', { name: 'Tambah supplier' }))

    await waitFor(() =>
      expect(saveSupplierMock).toHaveBeenCalledWith({
        data: { name: 'CV Makmur', contact: null, isPkp: true },
      }),
    )
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/acme/admin/stock/documents/suppliers'),
    )
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('keeps system supplier non-PKP on edit', async () => {
    const user = userEvent.setup()
    await renderPage({
      supplier: { id: 'sup-sys', name: 'Umum', contact: null, active: true, isSystem: true, isPkp: false },
    })

    const checkbox = screen.getByRole('checkbox', { name: 'Supplier PKP' }) as HTMLInputElement
    expect(checkbox.disabled).toBe(true)
    expect(screen.getByText('Supplier sistem selalu non-PKP.')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Simpan' }))
    await waitFor(() =>
      expect(saveSupplierMock).toHaveBeenCalledWith({
        data: { id: 'sup-sys', name: 'Umum', contact: null, isPkp: false },
      }),
    )
  })

  it('requires a name and blocks navigation when dirty', async () => {
    const user = userEvent.setup()
    const { router } = await renderPage({ withLeaveLink: true })

    await user.click(screen.getByRole('button', { name: 'Tambah supplier' }))
    expect(screen.getByText(/wajib diisi/i)).toBeTruthy()
    expect(saveSupplierMock).not.toHaveBeenCalled()

    await user.type(screen.getByLabelText('Nama supplier'), 'CV Draft')
    await user.click(screen.getByRole('link', { name: 'Leave' }))
    expect(await screen.findByRole('alertdialog')).toBeTruthy()
    expect(router.state.location.pathname).toBe('/acme/admin/stock/documents/suppliers/new')
  })
})
