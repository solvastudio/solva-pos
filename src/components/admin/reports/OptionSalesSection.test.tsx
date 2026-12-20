// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '~/components/ui'
import { changeLocale } from '~/i18n'
import { OptionSalesSection } from './OptionSalesSection'

const { reportMock } = vi.hoisted(() => ({ reportMock: vi.fn() }))

vi.mock('~/functions/reporting/reports.fn', () => ({
  getOptionSalesReportFn: reportMock,
  exportReportCsvFn: vi.fn(),
}))

const report = (costVisible: boolean) => ({
  ok: true as const,
  data: {
    range: { from: '2026-12-01', to: '2026-12-01' },
    rows: [
      {
        optionKey: 'm1',
        modifierId: 'm1',
        optionName: 'Extra Shot',
        optionQty: '3',
        lineCount: 2,
        priceDeltaTotal: 12000,
        costTotal: null,
        marginTotal: null,
      },
    ],
    totals: { priceDeltaTotal: 12000, costTotal: null, marginTotal: null },
    costVisible,
    truncated: false,
    tooBroad: false,
  },
})

function renderSection() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <OptionSalesSection tenantSlug="acme" filter={{ outletIds: [], groupBy: 'DAY' }} />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  await changeLocale('en-US')
})

afterEach(cleanup)

describe('OptionSalesSection', () => {
  it('shows cost columns with unknown cost spelled out', async () => {
    reportMock.mockResolvedValueOnce(report(true))
    renderSection()
    expect(await screen.findAllByText('Extra Shot')).not.toHaveLength(0)
    expect(screen.getAllByRole('columnheader')).toHaveLength(6)
  })

  it('leaves cost and margin columns out without the permission', async () => {
    reportMock.mockResolvedValueOnce(report(false))
    renderSection()
    expect(await screen.findAllByText('Extra Shot')).not.toHaveLength(0)
    expect(screen.getAllByRole('columnheader')).toHaveLength(4)
  })
})
