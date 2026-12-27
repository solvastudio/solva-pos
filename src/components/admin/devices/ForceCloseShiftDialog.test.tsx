// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui/Toast'
import { changeLocale } from '~/i18n'
import type { OpenShiftAdminRow } from '~/modules/shift/public'
import { ForceCloseShiftDialog } from './ForceCloseShiftDialog'

vi.mock('~/functions/shift/force-close.fn', () => ({ forceCloseShiftFn: vi.fn() }))

afterEach(() => {
  cleanup()
})

describe('ForceCloseShiftDialog', () => {
  it('keeps what the admin typed when the same shift is refetched', async () => {
    await changeLocale('en-US')
    const client = new QueryClient()
    const shift = { id: 'shift-1', lastSyncAt: null, pendingCount: 0 } as unknown as OpenShiftAdminRow
    const dialog = (row: OpenShiftAdminRow) => (
      <QueryClientProvider client={client}>
        <ToastProvider>
          <ForceCloseShiftDialog tenantSlug="acme" shift={row} onClose={() => {}} />
        </ToastProvider>
      </QueryClientProvider>
    )
    const { rerender } = render(dialog(shift))
    const cash = screen.getByRole('spinbutton') as HTMLInputElement
    fireEvent.change(cash, { target: { value: '250000' } })

    rerender(dialog({ ...shift, pendingCount: 2 }))
    expect(cash.value).toBe('250000')

    rerender(dialog({ ...shift, id: 'shift-2' }))
    expect(cash.value).toBe('')
  })
})
