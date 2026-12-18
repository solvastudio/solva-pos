// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MatrixFilterBar } from './MatrixControls'

vi.mock('~/queries/catalog.queries', () => ({
  categoriesQueryOptions: () => ({ queryKey: ['categories-test'], queryFn: async () => [] }),
}))

afterEach(cleanup)

describe('MatrixFilterBar search box', () => {
  it('submits the search and leaves the text focused and selected for the next scan (BR-CAT-056)', async () => {
    const onSearch = vi.fn()
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MatrixFilterBar
          tenantSlug="t"
          q={undefined}
          categoryId={undefined}
          searchLabel="Search"
          toggleLabel="Toggle"
          toggleChecked={false}
          onSearch={onSearch}
          onCategoryChange={vi.fn()}
          onToggle={vi.fn()}
        />
      </QueryClientProvider>,
    )
    const input = screen.getByRole('textbox', { name: 'Search' }) as HTMLInputElement
    await userEvent.type(input, '8991001000002{Enter}')

    expect(onSearch).toHaveBeenCalledWith('8991001000002')
    expect(document.activeElement).toBe(input)
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(input.value.length)
  })
})
