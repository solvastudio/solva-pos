// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { GrDetailView } from './GrDetailView'

const OUTLET_A = { id: '00000000-0000-4000-8000-000000000021', code: 'OUT01', name: 'Outlet A' }
const SUPPLIER_UMUM = {
  id: '00000000-0000-4000-8000-000000000031',
  name: 'Umum',
  contact: null,
  active: true,
  isSystem: true,
  isPkp: false,
}

const { optionsMock, getGrMock, suppliersMock } = vi.hoisted(() => ({
  optionsMock: vi.fn(async () => [] as unknown[]),
  getGrMock: vi.fn(async (_arg?: unknown) => null as unknown),
  suppliersMock: vi.fn(async () => [] as unknown[]),
}))

vi.mock('~/functions/identity/org.fn', () => ({ listOutletOptionsFn: optionsMock }))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  getGrFn: getGrMock,
  listSuppliersFn: suppliersMock,
}))
vi.mock('~/functions/inventory/stock-write.fn', () => ({
  updateGrHeaderFn: vi.fn(async () => ({ ok: true as const, data: { id: 'g1' } })),
}))

function baseDetail(overrides: Record<string, unknown> = {}) {
  return {
    id: 'g1',
    docNo: 'GR-1',
    status: 'POSTED',
    cancelReason: null,
    outletId: OUTLET_A.id,
    supplierId: SUPPLIER_UMUM.id,
    businessDate: '2026-11-20',
    supplierInvoiceDate: '2026-11-20',
    supplierRef: 'FAK-1',
    noInvoiceReason: null,
    note: null,
    isPkp: false,
    supplierIsPkp: false,
    pricesIncludePpn: false,
    docDiscountType: null,
    docDiscountPct: null,
    docDiscountInput: null,
    docDiscountAmount: 0,
    grossTotal: 5000,
    lineDiscountTotal: 0,
    chargesTotal: 0,
    ppnAmount: 0,
    invoiceTotal: 5000,
    allocMode: 'AUTO',
    totalValue: 5000,
    charges: [],
    lines: [],
    ...overrides,
  }
}

async function renderDetail(props: Partial<React.ComponentProps<typeof GrDetailView>> = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return renderWithRouter(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <GrDetailView
          id={props.id ?? 'g1'}
          canViewCost={props.canViewCost ?? true}
          canCostAdjust={props.canCostAdjust ?? false}
          back={props.back}
        />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  optionsMock.mockResolvedValue([OUTLET_A])
  suppliersMock.mockResolvedValue([SUPPLIER_UMUM])
  getGrMock.mockReset()
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('GrDetailView', () => {
  it('renders CANCELED detail read-only with cancel reason and without Correct header', async () => {
    getGrMock.mockResolvedValue(
      baseDetail({
        id: 'gr-canc',
        docNo: 'DRAFT-C',
        status: 'CANCELED',
        cancelReason: 'wrong supplier',
        supplierInvoiceDate: null,
      }),
    )

    await renderDetail({ id: 'gr-canc', canCostAdjust: true })
    expect(await screen.findByText('Canceled: wrong supplier')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Correct header' })).toBeNull()
  })

  it('formats GR detail line quantity according to active locale', async () => {
    await changeLocale('id-ID')
    getGrMock.mockResolvedValue(
      baseDetail({
        id: 'gr-1500',
        docNo: 'GR-1500',
        lines: [
          {
            id: 'l1',
            lineNo: 1,
            skuId: '00000000-0000-4000-8000-000000000001',
            skuCode: 'SUSU',
            productName: 'Susu UHT',
            uomId: '00000000-0000-4000-8000-000000000011',
            uomCode: 'pcs',
            qty: '1500.0000',
            qtyBonus: '0',
            conversionFactor: '1',
            qtyBase: '1500.0000',
            qtyBonusBase: '0',
            unitCost: 5000,
            lineValue: 7500000,
            discountType: null,
            discountPct: null,
            discountInput: null,
            lineDiscount: 0,
            lineNet: 7500000,
            taxable: true,
            docDiscountAlloc: 0,
            chargeAlloc: 0,
            ppnAlloc: 0,
            costValue: 7500000,
          },
        ],
      }),
    )

    await renderDetail({ id: 'gr-1500' })
    expect((await screen.findAllByText(/^1\.500\b/)).length).toBeGreaterThan(0)
  })

  it('shows every line field read-only in the GR detail, deriving the unit price of a gross-typed line', async () => {
    getGrMock.mockResolvedValue(
      baseDetail({
        id: 'gr-2000',
        docNo: 'GR-2000',
        grossTotal: 120000,
        lineDiscountTotal: 6000,
        invoiceTotal: 114000,
        totalValue: 114000,
        lines: [
          {
            id: 'l1',
            lineNo: 1,
            skuId: '00000000-0000-4000-8000-000000000001',
            skuCode: 'SUSU',
            productName: 'Susu UHT',
            uomId: '00000000-0000-4000-8000-000000000013',
            uomCode: 'dus',
            qty: '10',
            qtyBonus: '0',
            unitCost: null,
            lineValue: 120000,
            discountType: 'PERCENT',
            discountPct: '5',
            lineDiscount: 6000,
            lineNet: 114000,
            taxable: false,
            costValue: 114000,
          },
        ],
      }),
    )

    await renderDetail({ id: 'gr-2000' })
    const row = (await screen.findByText('SUSU — Susu UHT')).closest('tr')!
    const cells = within(row)
    expect(cells.getByText('dus')).toBeTruthy()
    expect(cells.getByText(/^Rp ?12[.,]000$/)).toBeTruthy()
    expect(cells.getByText(/^Rp ?120[.,]000$/)).toBeTruthy()
    expect(cells.getByText('5%')).toBeTruthy()
    expect(cells.getByText('No')).toBeTruthy()
  })

  it('shows VAT-inclusive mode help text in GrDetailView when pricesIncludePpn is true', async () => {
    getGrMock.mockResolvedValue(
      baseDetail({
        id: 'gr-inc',
        docNo: 'GR-INC',
        isPkp: true,
        supplierIsPkp: true,
        pricesIncludePpn: true,
        grossTotal: 175000,
        lineDiscountTotal: 10000,
        ppnAmount: 9900,
        invoiceTotal: 174900,
        totalValue: 165000,
      }),
    )

    await renderDetail({ id: 'gr-inc' })
    expect(await screen.findByText('Prices include VAT')).toBeTruthy()
    expect(
      screen.getByText(
        'Typed prices and fixed discounts already include VAT. Stored values and reports stay before VAT.',
      ),
    ).toBeTruthy()
  })

  it('offers Edit for a draft and Copy for a posted document as links', async () => {
    getGrMock.mockResolvedValue(baseDetail({ id: 'g1', docNo: 'DRAFT-1', status: 'DRAFT' }))
    await renderDetail({ id: 'g1' })

    const editLink = await screen.findByRole('link', { name: 'Edit' })
    expect(editLink.getAttribute('href')).toContain('/acme/admin/stock/documents/receipts/g1/edit')
    expect(screen.queryByRole('link', { name: 'Copy to new draft' })).toBeNull()

    cleanup()
    getGrMock.mockResolvedValue(baseDetail({ id: 'g1', docNo: 'GR-1', status: 'POSTED' }))
    await renderDetail({ id: 'g1' })

    const copyLink = await screen.findByRole('link', { name: 'Copy to new draft' })
    expect(copyLink.getAttribute('href')).toContain('/acme/admin/stock/documents/receipts/new?copyFrom=g1')
  })

  it('links a posted receipt to a new GR adjustment and a new purchase return for a cost adjuster', async () => {
    getGrMock.mockResolvedValue(baseDetail({ id: 'g1', docNo: 'GR-1', status: 'POSTED' }))
    await renderDetail({ id: 'g1', canCostAdjust: true })

    const graLink = await screen.findByRole('link', { name: 'Create GR adjustment' })
    const grrLink = screen.getByRole('link', { name: 'Create purchase return' })
    expect(graLink.getAttribute('href')).toContain('/gr-adjustments/new?goodsReceiptId=g1')
    expect(grrLink.getAttribute('href')).toContain('/purchase-returns/new?goodsReceiptId=g1')

    cleanup()
    await renderDetail({ id: 'g1', canCostAdjust: false })
    await screen.findByRole('heading', { name: 'Receipt GR-1' })
    expect(screen.queryByRole('link', { name: 'Create GR adjustment' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Create purchase return' })).toBeNull()
  })
})
