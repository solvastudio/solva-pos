// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { setPinFn } from '~/functions/identity/pin.fn'
import { changeLocale } from '~/i18n'
import type { MemberDirectoryView } from '~/modules/identity/shared'
import { PinDialog } from './PinDialog'

vi.mock('~/functions/identity/pin.fn', () => ({
  setPinFn: vi.fn(async () => ({ ok: true })),
  resetPinFn: vi.fn(),
}))

const target = { appUserId: 'u1', displayName: 'Dewi', pinStatus: 'unset' } as MemberDirectoryView

beforeEach(async () => {
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('PinDialog', () => {
  it('saves only when the repeated PIN matches', async () => {
    const user = userEvent.setup()
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <PinDialog tenantSlug="acme" target={target} onOpenChange={() => {}} />
        </ToastProvider>
      </QueryClientProvider>,
    )

    await user.type(screen.getByLabelText('Terminal PIN (6 digits)'), '482719')
    await user.type(screen.getByLabelText('Repeat PIN'), '482718')
    await user.click(screen.getByRole('button', { name: 'Save PIN' }))
    expect(screen.getAllByText('The repeated PIN does not match.').length).toBeGreaterThan(0)
    expect(setPinFn).not.toHaveBeenCalled()

    await user.clear(screen.getByLabelText('Repeat PIN'))
    await user.type(screen.getByLabelText('Repeat PIN'), '482719')
    await user.click(screen.getByRole('button', { name: 'Save PIN' }))
    expect(setPinFn).toHaveBeenCalledWith({ data: { userId: 'u1', pin: '482719' } })
  })
})
