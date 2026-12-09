// @vitest-environment jsdom
import { useLocation } from '@tanstack/react-router'
import { cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { useStockWarnings } from './stock-doc-route'

afterEach(() => {
  cleanup()
})

function Probe() {
  const warnings = useStockWarnings()
  return <p>{warnings.map((w) => w.key).join(',')}</p>
}

function EditOnly() {
  const pathname = useLocation({ select: (l) => l.pathname })
  return pathname.endsWith('/edit') ? <Probe /> : null
}

describe('useStockWarnings', () => {
  it('shows the carried warnings once and removes them from the history entry', async () => {
    const { router } = await renderWithRouter(<EditOnly />)
    await router.navigate({
      to: '/acme/admin/stock/documents/receipts/g1/edit' as never,
      state: { stockWarnings: [{ key: 'admin.stock.warn.duplicateInvoice', params: {} }] } as never,
    })
    expect(await screen.findByText('admin.stock.warn.duplicateInvoice')).toBeTruthy()
    await waitFor(() => expect(router.state.location.state.stockWarnings).toBeUndefined())
    expect(router.state.location.pathname).toBe('/acme/admin/stock/documents/receipts/g1/edit')
  })
})
