// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OutletsSection } from '~/components/admin/settings/OutletsSection'
import { ToastProvider } from '~/components/ui'
import '~/i18n'

const createOutlet = vi.fn()
const entity = vi.hoisted(() => ({ isPkp: false }))
vi.mock('~/functions/identity/org.fn', () => ({
  createOutletFn: (input: unknown) => createOutlet(input),
  updateOutletFn: vi.fn(),
  getOutletDeactivationImpactFn: vi.fn(async () => ({
    openShifts: 1,
    openBills: 2,
    incomingTransfers: 0,
    stockedSkus: 0,
  })),
}))
vi.mock('~/queries/identity.queries', () => ({
  legalEntitiesQueryOptions: () => ({
    queryKey: ['entities'],
    queryFn: async () => [{ id: '11111111-1111-4111-8111-111111111111', name: 'CV Kecil', isPkp: entity.isPkp }],
  }),
  outletsQueryOptions: () => ({
    queryKey: ['outlets'],
    queryFn: async () => [
      {
        id: '22222222-2222-4222-8222-222222222222',
        code: 'TMR',
        name: 'Tamrin',
        legalEntityId: '11111111-1111-4111-8111-111111111111',
        timezone: 'Asia/Jakarta',
        dayCutoffTime: '00:00',
        taxProfile: 'PPN_PB1',
        priceTaxMode: 'INCLUSIVE',
        isActive: true,
      },
    ],
  }),
}))

afterEach(() => {
  cleanup()
  entity.isPkp = false
})

function renderSection() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <OutletsSection tenantSlug="acme" canCreateOutlet />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

describe('outlet settings (SCR-A07, CMP-28)', () => {
  it('names the tax profile, focuses the first bad field, follows input and hides PPN for non-PKP', async () => {
    const user = userEvent.setup()
    renderSection()
    // The table renders both its desktop and card layouts.
    expect(await screen.findAllByText('PPN + PB1 (dua pajak per barang)')).not.toHaveLength(0)
    expect(screen.queryByText('PPN_PB1')).toBeNull()

    await user.click(screen.getByRole('button', { name: /tambah outlet/i }))
    await user.click(screen.getByRole('button', { name: 'Simpan' }))

    const code = screen.getByLabelText('Kode outlet')
    const name = screen.getByLabelText('Nama outlet')
    expect(document.activeElement).toBe(code)
    expect(screen.getByRole('radiogroup')).toHaveAttribute('aria-invalid', 'true')
    expect(name).toHaveAttribute('aria-invalid', 'true')

    await user.type(name, 'Cabang Dua')
    expect(name).not.toHaveAttribute('aria-invalid')
    expect(createOutlet).not.toHaveBeenCalled()

    await user.click(screen.getByRole('combobox', { name: 'Profil pajak' }))
    expect(screen.getByRole('option', { name: 'PB1 (Pajak Restoran)' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'PPN' })).toBeNull()
  })

  it('warns when a PKP entity gets an untaxed outlet', async () => {
    entity.isPkp = true
    const user = userEvent.setup()
    renderSection()
    await screen.findAllByText('PPN + PB1 (dua pajak per barang)')
    await user.click(screen.getByRole('button', { name: /tambah outlet/i }))

    expect(screen.getByText(/Entitas hukum ini PKP/)).toBeInTheDocument()
    await user.click(screen.getByRole('combobox', { name: 'Profil pajak' }))
    await user.click(screen.getByRole('option', { name: 'PPN' }))
    expect(screen.queryByText(/Entitas hukum ini PKP/)).toBeNull()
  })

  it('warns with non-zero leftover counts when switching off an active outlet', async () => {
    const user = userEvent.setup()
    renderSection()
    await screen.findAllByText('PPN + PB1 (dua pajak per barang)')
    await user.click(screen.getAllByRole('button', { name: /ubah|edit/i })[0]!)
    await user.click(screen.getByRole('switch'))

    expect(await screen.findByText('Shift masih terbuka: 1')).toBeInTheDocument()
    expect(screen.getByText('Bill masih terbuka: 2')).toBeInTheDocument()
    expect(screen.queryByText(/Transfer masuk/)).toBeNull()
  })
})
