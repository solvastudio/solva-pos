// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { StockDocListFilters } from './StockDocListFilters'

vi.mock('~/functions/identity/org.fn', () => ({
  listOutletOptionsFn: async () => [{ id: 'o1', code: 'OUT01', name: 'Outlet A' }],
}))

beforeEach(async () => {
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

async function setup(search: Partial<Parameters<typeof StockDocListFilters>[0]['search']> = {}) {
  const onSearchChange = vi.fn()
  const onOutletChange = vi.fn()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  await renderWithRouter(
    <QueryClientProvider client={client}>
      <StockDocListFilters
        idPrefix="t"
        search={{ q: undefined, status: undefined, supplierId: undefined, from: undefined, to: undefined, ...search }}
        outletId=""
        onOutletChange={onOutletChange}
        onSearchChange={onSearchChange}
        statuses={['DRAFT', 'POSTED']}
        suppliers={[{ id: 's1', name: 'Umum' }]}
      />
    </QueryClientProvider>,
  )
  return { onSearchChange, onOutletChange }
}

describe('StockDocListFilters', () => {
  it('applies the search text on Enter, not while typing', async () => {
    const { onSearchChange } = await setup()
    const user = userEvent.setup()
    const box = screen.getByRole('searchbox')
    await user.type(box, 'susu')
    expect(onSearchChange).not.toHaveBeenCalled()
    await user.type(box, '{Enter}')
    expect(onSearchChange).toHaveBeenCalledWith({ q: 'susu', from: undefined, to: undefined })
  })

  it('applies the search text with the Apply button', async () => {
    const { onSearchChange } = await setup()
    const user = userEvent.setup()
    await user.type(screen.getByRole('searchbox'), 'gula')
    await user.click(screen.getByRole('button', { name: 'Apply' }))
    expect(onSearchChange).toHaveBeenCalledWith({ q: 'gula', from: undefined, to: undefined })
  })

  it('shows the default-range hint while both dates are empty', async () => {
    await setup()
    expect(screen.getByText('Empty = last 30 business days')).toBeTruthy()
  })

  it('shows a per-field error and does not apply when only one date is filled', async () => {
    const { onSearchChange } = await setup({ from: '2026-11-01' })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Apply' }))
    expect(onSearchChange).not.toHaveBeenCalled()
    expect(screen.getByText(/both|required/i)).toBeTruthy()
  })

  it('clears every filter on reset', async () => {
    const { onSearchChange, onOutletChange } = await setup({ q: 'abc', status: 'DRAFT' })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Reset filters' }))
    expect(onOutletChange).toHaveBeenCalledWith('')
    expect(onSearchChange).toHaveBeenCalledWith({
      q: undefined,
      status: undefined,
      supplierId: undefined,
      from: undefined,
      to: undefined,
    })
  })
})
