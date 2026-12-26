// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { changeLocale } from '~/i18n'
import type { PermissionCode } from '~/modules/identity/shared'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { StockOverviewActions } from './StockOverviewActions'

beforeEach(async () => {
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

async function renderActions(permissions: PermissionCode[]) {
  await renderWithRouter(<StockOverviewActions permissions={permissions} back="/acme/admin/stock" />)
}

describe('StockOverviewActions', () => {
  it('offers to record damaged goods to a stock adjuster', async () => {
    await renderActions(['report.view', 'inventory.stock_adjust'])
    expect(screen.getByRole('link', { name: 'Record damaged goods' }).getAttribute('href')).toBe(
      '/acme/admin/stock/documents/stock-adjustments/new?back=%2Facme%2Fadmin%2Fstock',
    )
    expect(screen.queryByRole('link', { name: 'Opening balance' })).toBeNull()
  })

  it('offers the opening balance to a cost adjuster', async () => {
    await renderActions(['report.view', 'inventory.cost_adjust'])
    expect(screen.getByRole('link', { name: 'Opening balance' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Record damaged goods' })).toBeNull()
  })

  it('offers nothing to a member who only reads reports', async () => {
    await renderActions(['report.view', 'inventory.manage'])
    expect(screen.queryByRole('link')).toBeNull()
  })
})
