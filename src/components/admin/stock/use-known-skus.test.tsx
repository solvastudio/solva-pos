// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SkuPickerOption } from '~/modules/catalog/shared'
import { toPickerOption } from '../../../../tests/helpers/sku-picker-mocks'
import { useKnownSkus } from './stock-shared'

const { byIdsMock } = vi.hoisted(() => ({
  byIdsMock: vi.fn(async (_arg: { data: { skuIds: string[] } }) => [] as SkuPickerOption[]),
}))

vi.mock('~/hooks/use-current-tenant', () => ({
  useCurrentTenant: () => ({ tenantId: 't-1', slug: 'acme', name: 'Acme', basePath: '/acme' }),
}))
vi.mock('~/functions/inventory/stock-read.fn', () => ({
  getSkuOptionsByIdsFn: byIdsMock,
  listTransferDestinationsFn: vi.fn(),
}))
vi.mock('~/functions/identity/org.fn', () => ({ listOutletOptionsFn: vi.fn() }))

const PCS = { uomId: 'u-pcs', uomCode: 'pcs', factor: '1', isBase: true }
const sku = (id: string) =>
  toPickerOption({
    skuId: id,
    skuCode: id.toUpperCase(),
    productName: `Product ${id}`,
    productType: 'RETAIL',
    baseUomId: 'u-pcs',
    baseUomCode: 'pcs',
    taxable: true,
    uoms: [PCS],
  })

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

describe('useKnownSkus', () => {
  beforeEach(() => {
    byIdsMock.mockReset()
    byIdsMock.mockImplementation(async ({ data }) => data.skuIds.filter((id) => id !== 'gone').map(sku))
  })

  it('fetches only the SKUs of the lines, once, with sorted unique ids', async () => {
    const { result } = renderHook(() => useKnownSkus(['b', '', 'a', 'b']), { wrapper })
    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.skus.map((s) => s.skuId).sort()).toEqual(['a', 'b']))
    expect(byIdsMock).toHaveBeenCalledTimes(1)
    expect(byIdsMock).toHaveBeenCalledWith({ data: { skuIds: ['a', 'b'] } })
    await waitFor(() => expect(result.current.loading).toBe(false))
  })

  it('does not fetch when no line has a SKU', async () => {
    renderHook(() => useKnownSkus(['', '']), { wrapper })
    await new Promise((r) => setTimeout(r, 20))
    expect(byIdsMock).not.toHaveBeenCalled()
  })

  it('remembers picked SKUs without fetching them', async () => {
    const { result, rerender } = renderHook(({ ids }) => useKnownSkus(ids), {
      wrapper,
      initialProps: { ids: [] as string[] },
    })
    act(() => result.current.remember([sku('p')]))
    rerender({ ids: ['p'] })
    await waitFor(() => expect(result.current.skus.map((s) => s.skuId)).toEqual(['p']))
    expect(byIdsMock).not.toHaveBeenCalled()
  })

  it('ensure fetches only unknown ids, keeps the requested order and skips inactive ones', async () => {
    const { result } = renderHook(() => useKnownSkus([]), { wrapper })
    act(() => result.current.remember([sku('known')]))
    let rows: Awaited<ReturnType<typeof result.current.ensure>> = []
    await act(async () => {
      rows = await result.current.ensure(['new', 'gone', 'known'])
    })
    expect(rows.map((r) => r.skuId)).toEqual(['new', 'known'])
    expect(byIdsMock).toHaveBeenCalledTimes(1)
    expect(byIdsMock).toHaveBeenCalledWith({ data: { skuIds: ['gone', 'new'] } })
    await waitFor(() => expect(result.current.skus.map((s) => s.skuId).sort()).toEqual(['known', 'new']))
  })
})
