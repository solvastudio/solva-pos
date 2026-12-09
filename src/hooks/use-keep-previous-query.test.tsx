// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useKeepPreviousQuery } from './use-keep-previous-query'

afterEach(() => {
  cleanup()
})

function Probe({ page }: { page: number }) {
  const { query, busy } = useKeepPreviousQuery({
    queryKey: ['page', page],
    queryFn: () =>
      new Promise<string>((resolve) => {
        setTimeout(() => resolve(`page-${page}`), 20)
      }),
  })
  return (
    <div>
      <p data-testid="data">{query.data ?? 'none'}</p>
      <p data-testid="busy">{String(busy)}</p>
    </div>
  )
}

describe('useKeepPreviousQuery', () => {
  it('keeps the previous data and reports busy while the next page loads', async () => {
    const client = new QueryClient()
    const ui = (page: number) => (
      <QueryClientProvider client={client}>
        <Probe page={page} />
      </QueryClientProvider>
    )
    const { rerender } = render(ui(1))
    await waitFor(() => expect(screen.getByTestId('data').textContent).toBe('page-1'))

    rerender(ui(2))
    expect(screen.getByTestId('data').textContent).toBe('page-1')
    expect(screen.getByTestId('busy').textContent).toBe('true')

    await waitFor(() => expect(screen.getByTestId('data').textContent).toBe('page-2'))
    expect(screen.getByTestId('busy').textContent).toBe('false')
  })
})
