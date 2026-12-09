// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { changeLocale } from '~/i18n'
import type { PermissionCode } from '~/modules/identity/shared'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { StockDocumentsLayout } from './StockDocumentsLayout'

const perms = (...codes: string[]) => codes as PermissionCode[]

beforeEach(async () => {
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('StockDocumentsLayout', () => {
  it('shows only GR adjustments and Purchase returns for a cost adjuster', async () => {
    await renderWithRouter(<StockDocumentsLayout permissions={perms('inventory.cost_adjust')} />, {
      url: '/acme/admin/stock/documents/gr-adjustments',
    })
    expect(screen.getByRole('link', { name: 'GR adjustments' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('link', { name: 'Purchase returns' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Goods receipt' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Transfers' })).toBeNull()
  })

  it('hides cost document types from a member who only manages stock', async () => {
    await renderWithRouter(<StockDocumentsLayout permissions={perms('inventory.manage')} />, {
      url: '/acme/admin/stock/documents/receipts',
    })
    expect(screen.getByRole('link', { name: 'Goods receipt' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'GR adjustments' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Stock adjustments' })).toBeNull()
  })

  it('shows Stock adjustments for a stock adjuster', async () => {
    await renderWithRouter(<StockDocumentsLayout permissions={perms('inventory.stock_adjust')} />, {
      url: '/acme/admin/stock/documents/stock-adjustments',
    })
    expect(screen.getByRole('link', { name: 'Stock adjustments' })).toBeTruthy()
  })

  it('hides the switcher on a form page', async () => {
    await renderWithRouter(<StockDocumentsLayout permissions={perms('inventory.manage')} />, {
      url: '/acme/admin/stock/documents/receipts/new',
    })
    expect(screen.queryByRole('navigation')).toBeNull()
  })
})
