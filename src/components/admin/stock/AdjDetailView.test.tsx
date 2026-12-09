// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { AdjDetailView } from './AdjDetailView'

const OUTLET_A = { id: '00000000-0000-4000-8000-000000000021', code: 'OUT01', name: 'Outlet A' }

const { getAdjMock } = vi.hoisted(() => ({
  getAdjMock: vi.fn(async (_arg?: unknown) => null as unknown),
}))

vi.mock('~/functions/identity/org.fn', () => ({
  listOutletOptionsFn: async () => [OUTLET_A],
}))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  getAdjFn: getAdjMock,
}))

async function renderDetail(id: string, canViewCost = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <AdjDetailView id={id} canViewCost={canViewCost} back={undefined} />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  getAdjMock.mockReset()
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('AdjDetailView', () => {
  it('renders CANCELED detail read-only with cancel reason', async () => {
    getAdjMock.mockResolvedValue({
      id: 'adj-canc',
      docNo: 'DRAFT-ADJ-C',
      status: 'CANCELED',
      cancelReason: 'expired draft',
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      reason: 'RUSAK',
      note: null,
      totalValueDelta: null,
      lines: [],
    })

    await renderDetail('adj-canc')
    expect(await screen.findByText('Canceled: expired draft')).toBeTruthy()
  })

  it('offers Copy link for POSTED and CANCELED adjustments and Edit link for DRAFT', async () => {
    getAdjMock.mockResolvedValue({
      id: 'adj-posted',
      docNo: 'ADJ-P',
      status: 'POSTED',
      cancelReason: null,
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      reason: 'RUSAK',
      note: null,
      totalValueDelta: null,
      lines: [],
    })
    await renderDetail('adj-posted')
    const postedCopy = await screen.findByRole('link', { name: 'Copy to new draft' })
    expect(postedCopy.getAttribute('href')).toContain('/stock-adjustments/new?copyFrom=adj-posted')
    expect(screen.queryByRole('link', { name: 'Edit' })).toBeNull()

    cleanup()
    getAdjMock.mockResolvedValue({
      id: 'adj-canc',
      docNo: 'ADJ-C',
      status: 'CANCELED',
      cancelReason: 'dup',
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      reason: 'RUSAK',
      note: null,
      totalValueDelta: null,
      lines: [],
    })
    await renderDetail('adj-canc')
    const cancCopy = await screen.findByRole('link', { name: 'Copy to new draft' })
    expect(cancCopy.getAttribute('href')).toContain('/stock-adjustments/new?copyFrom=adj-canc')

    cleanup()
    getAdjMock.mockResolvedValue({
      id: 'adj-draft',
      docNo: 'DRAFT-ADJ',
      status: 'DRAFT',
      cancelReason: null,
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      reason: 'RUSAK',
      note: null,
      totalValueDelta: null,
      lines: [],
    })
    await renderDetail('adj-draft')
    const editLink = await screen.findByRole('link', { name: 'Edit' })
    expect(editLink.getAttribute('href')).toContain('/acme/admin/stock/documents/stock-adjustments/adj-draft/edit')
    expect(screen.queryByRole('link', { name: 'Copy to new draft' })).toBeNull()
  })
})
