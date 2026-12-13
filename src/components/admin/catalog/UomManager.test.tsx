// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import '~/i18n'
import { UomManager } from './UomManager'

const saveUom = vi.fn()
const deleteUom = vi.fn(async (_input: unknown) => ({ ok: true }))
vi.mock('~/functions/catalog/catalog-write.fn', () => ({
  saveUomFn: (input: unknown) => saveUom(input),
  deleteUomFn: (input: unknown) => deleteUom(input),
}))

function renderManager(uoms: Parameters<typeof UomManager>[0]['uoms']) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <UomManager tenantSlug="acme" uoms={uoms} canManage />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  cleanup()
})

describe('UomManager (FR-CAT-003, CMP-28)', () => {
  it('shows an empty state and puts a bad code error under its field', async () => {
    const user = userEvent.setup()
    renderManager([])
    expect(screen.getByText('Belum ada satuan.')).toBeInTheDocument()

    const code = screen.getByLabelText('Kode satuan')
    await user.type(code, 'p c')
    await user.click(screen.getByRole('button', { name: 'Tambah satuan' }))

    expect(screen.getByText(/1–12 huruf kecil/)).toBeInTheDocument()
    expect(document.activeElement).toBe(code)
    expect(saveUom).not.toHaveBeenCalled()
  })

  it('edits a unit in a dialog, leaving the add form empty', async () => {
    const user = userEvent.setup()
    renderManager([{ id: 'u1', code: 'pcs', name: 'Pieces', allowFraction: false }])

    await user.click(screen.getByRole('button', { name: 'Ubah' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByLabelText('Kode satuan')).toHaveValue('pcs')
    await user.click(dialog.getByRole('button', { name: 'Batal' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByLabelText('Kode satuan')).toHaveValue('')
  })

  it('deletes a unit only after confirmation', async () => {
    const user = userEvent.setup()
    renderManager([{ id: 'u1', code: 'pcs', name: 'Pieces', allowFraction: false }])

    await user.click(screen.getByRole('button', { name: 'Hapus' }))
    expect(deleteUom).not.toHaveBeenCalled()
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Hapus' }))
    expect(deleteUom).toHaveBeenCalledWith({ data: { id: 'u1' } })
  })
})
