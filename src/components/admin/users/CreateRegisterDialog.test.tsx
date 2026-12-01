// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { CreateRegisterDialog } from './CreateRegisterDialog'

vi.mock('~/functions/identity/register.fn', () => ({
  createRegisterFn: vi.fn(),
}))

type DialogProps = ComponentProps<typeof CreateRegisterDialog>

const OUTLETS = [
  { id: 'out-1', code: 'OUT01', name: 'Main' },
] as unknown as DialogProps['outlets']

function renderDialog(overrides: Partial<DialogProps> = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <CreateRegisterDialog
          open
          onOpenChange={() => {}}
          tenantSlug="acme"
          outlets={OUTLETS}
          todayYmd="2026-12-01"
          localeOptions={[{ value: '__FOLLOW__', label: 'Follow outlet' }]}
          {...overrides}
        />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('CreateRegisterDialog', () => {
  it('offers both register types by default', () => {
    renderDialog()
    expect(screen.getByText('Register type')).toBeTruthy()
    expect(screen.getByText('Waiter')).toBeTruthy()
    expect(screen.getByText('Cashier')).toBeTruthy()
  })

  it('hides the register type choice for a RETAIL tenant', () => {
    renderDialog({ fnbEnabled: false })
    expect(screen.queryByText('Register type')).toBeNull()
    expect(screen.queryByText('Waiter')).toBeNull()
  })
})
