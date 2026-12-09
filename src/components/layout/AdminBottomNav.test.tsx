// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeLocale } from '~/i18n'
import { adminBottomTabsFor } from '~/lib/admin-nav/bottom-tabs'
import { renderWithRouter } from '../../../tests/helpers/render-with-router'
import { AdminBottomNav } from './AdminBottomNav'

const tabs = adminBottomTabsFor(['report.view', 'catalog.view'])

async function renderNav(pathname = '/acme/admin', onMore = vi.fn()) {
  await renderWithRouter(
    <AdminBottomNav tabs={tabs} pathname={pathname} slug="acme" onMore={onMore} moreExpanded={false} />,
  )
  return onMore
}

beforeEach(async () => {
  await changeLocale('id-ID')
})

afterEach(() => {
  cleanup()
})

describe('AdminBottomNav', () => {
  it('renders one link per allowed tab plus the "More" button', async () => {
    await renderNav()
    const nav = screen.getByRole('navigation', { name: 'Navigasi bawah' })
    expect(nav).toBeInTheDocument()
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
      '/acme/admin',
      '/acme/admin/reports/sales',
      '/acme/admin/catalog',
      '/acme/admin/stock',
    ])
    expect(screen.getByRole('button', { name: 'Lainnya' })).toBeInTheDocument()
  })

  it('marks the tab whose area contains the current page', async () => {
    await renderNav('/acme/admin/reports/shifts')
    expect(screen.getByRole('link', { name: 'Laporan' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('link', { name: 'Beranda' }).getAttribute('aria-current')).toBeNull()
  })

  it('asks to open the drawer from the "More" button', async () => {
    const user = userEvent.setup()
    const onMore = await renderNav()
    await user.click(screen.getByRole('button', { name: 'Lainnya' }))
    expect(onMore).toHaveBeenCalledTimes(1)
  })

  it('has no accessibility violations', async () => {
    const { container } = await renderWithRouter(
      <AdminBottomNav tabs={tabs} pathname="/acme/admin" slug="acme" onMore={vi.fn()} moreExpanded={false} />,
    )
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(result.violations).toEqual([])
  })
})
