// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { GraDetailView } from './GraDetailView'

const OUTLET_A = { id: '00000000-0000-4000-8000-000000000021', code: 'OUT01', name: 'Outlet A' }
const GR_ID = '00000000-0000-4000-8000-000000000101'

const { getGraMock } = vi.hoisted(() => ({
  getGraMock: vi.fn(async (_arg?: unknown) => null as unknown),
}))

vi.mock('~/functions/identity/org.fn', () => ({
  listOutletOptionsFn: async () => [OUTLET_A],
}))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  getGraFn: getGraMock,
}))

async function renderDetail(id: string, canViewCost = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <GraDetailView id={id} canViewCost={canViewCost} back={undefined} />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  getGraMock.mockReset()
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('GraDetailView', () => {
  it('renders CANCELED detail read-only with cancel reason', async () => {
    getGraMock.mockResolvedValue({
      id: 'gra-canc',
      docNo: 'DRAFT-GRA-C',
      status: 'CANCELED',
      cancelReason: 'wrong amount',
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      goodsReceiptId: GR_ID,
      grDocNo: 'GR-OUT01-1226-0003',
      reason: 'BIAYA_SUSULAN',
      isPkp: false,
      note: null,
      totalCostDelta: 0,
      totalPpnDelta: 0,
      lines: [],
    })

    await renderDetail('gra-canc')
    expect(await screen.findByText('Canceled: wrong amount')).toBeTruthy()
  })

  it('offers Copy link on CANCELED GRA, Edit link on DRAFT GRA, and neither on POSTED GRA', async () => {
    getGraMock.mockResolvedValue({
      id: 'gra-posted',
      docNo: 'GRA-P',
      status: 'POSTED',
      cancelReason: null,
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      goodsReceiptId: GR_ID,
      grDocNo: 'GR-OUT01-1226-0003',
      reason: 'BIAYA_SUSULAN',
      isPkp: false,
      note: null,
      totalCostDelta: 0,
      totalPpnDelta: 0,
      lines: [],
    })
    await renderDetail('gra-posted')
    expect(await screen.findByText('GR adjustment GRA-P')).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Copy to new draft' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Edit' })).toBeNull()

    cleanup()
    getGraMock.mockResolvedValue({
      id: 'gra-canc',
      docNo: 'GRA-C',
      status: 'CANCELED',
      cancelReason: 'dup',
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      goodsReceiptId: GR_ID,
      grDocNo: 'GR-OUT01-1226-0003',
      reason: 'BIAYA_SUSULAN',
      isPkp: false,
      note: null,
      totalCostDelta: 0,
      totalPpnDelta: 0,
      lines: [],
    })
    await renderDetail('gra-canc')
    const copyLink = await screen.findByRole('link', { name: 'Copy to new draft' })
    expect(copyLink.getAttribute('href')).toContain('/gr-adjustments/new?copyFrom=gra-canc')

    cleanup()
    getGraMock.mockResolvedValue({
      id: 'gra-draft',
      docNo: 'DRAFT-GRA',
      status: 'DRAFT',
      cancelReason: null,
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      goodsReceiptId: GR_ID,
      grDocNo: 'GR-OUT01-1226-0003',
      reason: 'BIAYA_SUSULAN',
      isPkp: false,
      note: null,
      totalCostDelta: 0,
      totalPpnDelta: 0,
      lines: [],
    })
    await renderDetail('gra-draft')
    const editLink = await screen.findByRole('link', { name: 'Edit' })
    expect(editLink.getAttribute('href')).toContain('/acme/admin/stock/documents/gr-adjustments/gra-draft/edit')
  })
})
