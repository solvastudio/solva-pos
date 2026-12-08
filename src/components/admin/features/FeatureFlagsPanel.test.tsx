// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import type { FeatureFlagDefinition } from '~/lib/feature-flags'
import { FeatureFlagsPanel } from './FeatureFlagsPanel'

const { setFlagMock } = vi.hoisted(() => ({
  setFlagMock: vi.fn(async (_arg?: unknown) => ({
    ok: true as const,
    data: { flagKey: 'inventory.gr_price_warning', enabled: true, params: { threshold_pct: 40 }, note: null },
  })),
}))

vi.mock('~/functions/catalog/catalog-write.fn', () => ({
  setFeatureFlagFn: setFlagMock,
  clearFeatureFlagFn: vi.fn(async () => ({ ok: true as const, data: null })),
}))

const PARAM_REGISTRY: Readonly<Record<string, FeatureFlagDefinition>> = {
  'inventory.gr_price_warning': {
    default: true,
    failMode: 'open',
    description: 'Warn on GR price deviation',
    descriptionKey: 'admin.features.flag.grPriceWarning',
    params: {
      threshold_pct: {
        type: 'int',
        min: 1,
        max: 100,
        default: 30,
        labelKey: 'admin.features.param.thresholdPct',
      },
    },
  },
}

beforeEach(async () => {
  setFlagMock.mockClear()
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('FeatureFlagsPanel numeric params', () => {
  it('shows default 30, rejects out-of-range 150 with error, and saves valid 40', async () => {
    const user = userEvent.setup()
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })
    render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <FeatureFlagsPanel tenantSlug="acme" flags={[]} registry={PARAM_REGISTRY} />
        </ToastProvider>
      </QueryClientProvider>,
    )

    const input = screen.getByLabelText('Threshold (%)') as HTMLInputElement
    expect(input.value).toBe('30')

    fireEvent.change(input, { target: { value: '150' } })
    expect(screen.getByText('Enter a whole number from 1 to 100.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(setFlagMock).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: '40' } })
    expect(screen.queryByText('Enter a whole number from 1 to 100.')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await vi.waitFor(() => expect(setFlagMock).toHaveBeenCalledTimes(1))

    expect(setFlagMock.mock.calls[0]![0]).toMatchObject({
      data: {
        key: 'inventory.gr_price_warning',
        enabled: true,
        params: { threshold_pct: 40 },
      },
    })
  })
})
