// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { ModifierBulkLinkDialog } from './ModifierBulkLinkDialog'

const { listProductsMock } = vi.hoisted(() => ({ listProductsMock: vi.fn() }))

vi.mock('~/functions/catalog/catalog-read.fn', () => ({
  listProductsFn: listProductsMock,
  listCategoriesFn: vi.fn(async () => []),
}))
vi.mock('~/functions/catalog/modifier.fn', () => ({ bulkLinkModifierGroupFn: vi.fn() }))

const page = (name: string) => ({ items: [{ id: name, name, code: name }], total: 60 })

afterEach(cleanup)

describe('ModifierBulkLinkDialog', () => {
  it('keeps the current menu list on screen while the next page loads', async () => {
    let deliver = (_page: ReturnType<typeof page>) => {}
    listProductsMock.mockImplementation(({ data }: { data: { page: number } }) =>
      data.page === 1
        ? Promise.resolve(page('First'))
        : new Promise((resolve) => {
            deliver = resolve
          }),
    )
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ToastProvider>
          <ModifierBulkLinkDialog
            open
            onOpenChange={() => {}}
            tenantSlug="acme"
            productId="p"
            groupId="g"
            groupName="Ice"
          />
        </ToastProvider>
      </QueryClientProvider>,
    )
    await screen.findByText('First (First)')

    fireEvent.click(screen.getByRole('button', { name: /^(Next|Berikutnya)$/ }))

    expect(screen.getByText('First (First)')).toBeTruthy()
    deliver(page('Second'))
    await screen.findByText('Second (Second)')
  })
})
