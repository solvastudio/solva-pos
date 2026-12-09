// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { GrrDetailView } from './GrrDetailView'

const OUTLET_A = { id: '00000000-0000-4000-8000-000000000021', code: 'OUT01', name: 'Outlet A' }
const SUPPLIER_UMUM = {
  id: '00000000-0000-4000-8000-000000000031',
  name: 'Umum',
  contact: null,
  active: true,
  isSystem: true,
  isPkp: false,
}
const GR_PKP = '00000000-0000-4000-8000-000000000101'

const { getGrrMock } = vi.hoisted(() => ({
  getGrrMock: vi.fn(async (_arg?: unknown) => null as unknown),
}))

vi.mock('~/functions/identity/org.fn', () => ({
  listOutletOptionsFn: async () => [OUTLET_A],
}))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  getGrrFn: getGrrMock,
  listSuppliersFn: async () => [SUPPLIER_UMUM],
}))

async function renderDetail(id: string, canViewCost = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <GrrDetailView id={id} canViewCost={canViewCost} back={undefined} />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  getGrrMock.mockReset()
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('GrrDetailView', () => {
  it('renders CANCELED detail read-only with cancel reason', async () => {
    getGrrMock.mockResolvedValue({
      id: 'grr-canc',
      docNo: 'DRAFT-GRR-C',
      status: 'CANCELED',
      cancelReason: 'returned in error',
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      goodsReceiptId: GR_PKP,
      grDocNo: 'GR-OUT01-1226-0007',
      supplierId: SUPPLIER_UMUM.id,
      isPkp: true,
      ppnAmount: 0,
      note: null,
      totalValue: 0,
      lines: [],
    })

    await renderDetail('grr-canc')
    expect(await screen.findByText('Canceled: returned in error')).toBeTruthy()
  })

  it('offers Copy link on CANCELED GRR, Edit link on DRAFT GRR, and neither on POSTED GRR', async () => {
    getGrrMock.mockResolvedValue({
      id: 'grr-posted',
      docNo: 'GRR-P',
      status: 'POSTED',
      cancelReason: null,
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      goodsReceiptId: GR_PKP,
      grDocNo: 'GR-OUT01-1226-0007',
      supplierId: SUPPLIER_UMUM.id,
      isPkp: true,
      ppnAmount: 0,
      note: null,
      totalValue: 0,
      lines: [],
    })
    await renderDetail('grr-posted')
    expect(await screen.findByText('Purchase return GRR-P')).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Copy to new draft' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Edit' })).toBeNull()

    cleanup()
    getGrrMock.mockResolvedValue({
      id: 'grr-canc',
      docNo: 'GRR-C',
      status: 'CANCELED',
      cancelReason: 'dup',
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      goodsReceiptId: GR_PKP,
      grDocNo: 'GR-OUT01-1226-0007',
      supplierId: SUPPLIER_UMUM.id,
      isPkp: true,
      ppnAmount: 0,
      note: null,
      totalValue: 0,
      lines: [],
    })
    await renderDetail('grr-canc')
    const copyLink = await screen.findByRole('link', { name: 'Copy to new draft' })
    expect(copyLink.getAttribute('href')).toContain('/purchase-returns/new?copyFrom=grr-canc')

    cleanup()
    getGrrMock.mockResolvedValue({
      id: 'grr-draft',
      docNo: 'DRAFT-GRR',
      status: 'DRAFT',
      cancelReason: null,
      outletId: OUTLET_A.id,
      businessDate: '2026-12-01',
      goodsReceiptId: GR_PKP,
      grDocNo: 'GR-OUT01-1226-0007',
      supplierId: SUPPLIER_UMUM.id,
      isPkp: true,
      ppnAmount: 0,
      note: null,
      totalValue: 0,
      lines: [],
    })
    await renderDetail('grr-draft')
    const editLink = await screen.findByRole('link', { name: 'Edit' })
    expect(editLink.getAttribute('href')).toContain('/acme/admin/stock/documents/purchase-returns/grr-draft/edit')
  })
})
