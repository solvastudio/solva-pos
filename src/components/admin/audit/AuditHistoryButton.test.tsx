// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { changeLocale, ensureAdminI18n } from '~/i18n'

const { listAuditFnMock } = vi.hoisted(() => ({
  listAuditFnMock: vi.fn().mockResolvedValue({ rows: [], nextCursor: null, total: 0 }),
}))

vi.mock('~/hooks/use-current-tenant', () => ({
  useCurrentTenant: () => ({ tenantId: 't1', slug: 'acme', name: 'Acme', basePath: '/acme' }),
}))

vi.mock('~/functions/audit/audit.fn', () => ({
  listAuditFn: listAuditFnMock,
}))

import { AuditHistoryButton } from './AuditHistoryButton'

function renderButton() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <AuditHistoryButton
        entityType="outlet"
        entityId="11111111-1111-4111-8111-111111111111"
        canViewSensitive={false}
      />
    </QueryClientProvider>,
  )
}

beforeAll(async () => {
  await ensureAdminI18n()
  await changeLocale('id-ID')
})

afterEach(() => {
  cleanup()
  listAuditFnMock.mockClear()
})

describe('admin/audit AuditHistoryButton', () => {
  it('does not fetch history until clicked, then opens side panel titled Riwayat', () => {
    renderButton()

    const btn = screen.getByRole('button', { name: 'Riwayat' })
    expect(btn).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(listAuditFnMock).not.toHaveBeenCalled()

    fireEvent.click(btn)

    expect(screen.getByRole('dialog', { name: 'Riwayat' })).toBeTruthy()
    expect(listAuditFnMock).toHaveBeenCalledTimes(1)
  })
})
