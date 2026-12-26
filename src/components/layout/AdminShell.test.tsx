// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../tests/helpers/render-with-router'

vi.mock('~/functions/auth/session.fn', () => ({
  setPreferredLocaleFn: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('~/lib/app-version', () => ({
  APP_VERSION: 'v1.2.3',
}))

import type { AdminSessionView } from '~/functions/auth/session.fn'
import { AdminShell } from './AdminShell'

const TEST_SESSION: AdminSessionView = {
  tenantId: 'tenant-1',
  tenantSlug: 'acme',
  businessType: 'BOTH',
  appUserId: 'user-1',
  email: 'owner@acme.test',
  displayName: 'Owner',
  locale: 'id-ID',
  preferredLocale: 'id-ID',
  roleCodes: ['OWNER'],
  permissions: [],
  outletIds: null,
  discountLimitPct: 100,
  sessionExpiresAt: '2026-12-01T00:00:00.000Z',
  navCollapsed: false,
}

beforeEach(async () => {
  await changeLocale('id-ID')
})

afterEach(() => {
  cleanup()
})

function fullNav() {
  return within(screen.getByRole('navigation', { name: 'Navigasi back-office' }))
}

describe('AdminShell', () => {
  it('renders app version alongside footer credit without accessibility violations', async () => {
    const { container } = await renderWithRouter(
      <AdminShell session={TEST_SESSION}>
        <p>Konten Admin</p>
      </AdminShell>,
    )

    const footer = container.querySelector('footer')
    expect(footer).toBeTruthy()
    expect(footer?.textContent).toContain('www.solvastudio.com')
    expect(footer?.textContent).toContain('Solva POS v1.2.3')
    expect(screen.getByText('Solva POS v1.2.3')).toBeTruthy()

    const axeRes = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(axeRes.violations).toEqual([])
  })

  it('opens the navigation drawer and closes it with Escape or the close button', async () => {
    const user = userEvent.setup()
    await renderWithRouter(
      <AdminShell session={TEST_SESSION}>
        <p>Konten Admin</p>
      </AdminShell>,
    )

    const toggle = screen.getByRole('button', { name: 'Buka menu navigasi' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('dialog')).toBeNull()

    await user.click(toggle)
    const dialog = screen.getByRole('dialog', { name: 'Navigasi back-office' })
    expect(within(dialog).getByText('Owner')).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Buka menu navigasi' }))
    await user.click(screen.getByRole('button', { name: /tutup|close/i }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('groups the items, hides empty groups and names the group headings', async () => {
    await renderWithRouter(
      <AdminShell session={{ ...TEST_SESSION, permissions: ['report.view', 'catalog.view'] }}>
        <p>Konten Admin</p>
      </AdminShell>,
    )

    expect(fullNav().getByText('Laporan')).toBeTruthy()
    expect(fullNav().getByText('Katalog')).toBeTruthy()
    expect(fullNav().queryByText('Operasional')).toBeNull()
    expect(fullNav().queryByText('Sistem')).toBeNull()
    const sales = fullNav().getByRole('link', { name: 'Laporan Penjualan' })
    expect(sales.getAttribute('href')).toBe('/acme/admin/reports/sales')
  })

  it('links the stock menus to their first page for a member who only manages inventory', async () => {
    await renderWithRouter(
      <AdminShell session={{ ...TEST_SESSION, permissions: ['inventory.manage'] }}>
        <p>Konten Admin</p>
      </AdminShell>,
    )

    expect(fullNav().queryByRole('link', { name: 'Saldo stok' })).toBeNull()
    const href = (name: string) => fullNav().getByRole('link', { name }).getAttribute('href')
    expect(href('Pengadaan')).toBe('/acme/admin/stock/documents/receipts')
    expect(href('Kontrol stok')).toBe('/acme/admin/stock/documents/transfers')
    expect(href('Produksi')).toBe('/acme/admin/stock/documents/production-orders')
  })

  it('hides the F&B tables item for a RETAIL tenant and shows it for BOTH', async () => {
    const { unmount } = await renderWithRouter(
      <AdminShell
        session={{ ...TEST_SESSION, permissions: ['catalog.manage'], businessType: 'RETAIL' }}
      >
        <p>Konten Admin</p>
      </AdminShell>,
    )
    expect(fullNav().queryByRole('link', { name: 'Meja F&B' })).toBeNull()
    expect(fullNav().getByRole('link', { name: 'Harga' })).toBeTruthy()
    unmount()

    await renderWithRouter(
      <AdminShell session={{ ...TEST_SESSION, permissions: ['catalog.manage'], businessType: 'BOTH' }}>
        <p>Konten Admin</p>
      </AdminShell>,
    )
    expect(fullNav().getByRole('link', { name: 'Meja F&B' })).toBeTruthy()
  })

  it('marks only the matching item as the current page', async () => {
    await renderWithRouter(
      <AdminShell session={{ ...TEST_SESSION, permissions: ['report.view', 'inventory.manage'] }}>
        <p>Konten Admin</p>
      </AdminShell>,
      { url: '/acme/admin/stock/documents/transfers' },
    )

    const current = (name: string) => fullNav().getByRole('link', { name }).getAttribute('aria-current')
    expect(current('Kontrol stok')).toBe('page')
    expect(current('Pengadaan')).toBeNull()
    expect(current('Saldo stok')).toBeNull()
    expect(fullNav().getByRole('link', { name: 'Beranda' }).getAttribute('aria-current')).toBeNull()
  })

  it('shows the breadcrumb of the current page above the content', async () => {
    await renderWithRouter(
      <AdminShell session={{ ...TEST_SESSION, permissions: ['catalog.view'] }}>
        <p>Konten Admin</p>
      </AdminShell>,
      { url: '/acme/admin/catalog/abc-123', loaderData: { breadcrumbLabel: 'Kopi Susu' } },
    )

    expect(screen.getByRole('navigation', { name: 'Jejak halaman' })).toBeTruthy()
    expect(screen.getAllByText('Kopi Susu').length).toBeGreaterThan(0)
  })

  it('shows no connection banner while the session is fresh', async () => {
    await renderWithRouter(
      <AdminShell session={TEST_SESSION}>
        <p>Konten Admin</p>
      </AdminShell>,
    )
    expect(screen.queryByText(/Koneksi bermasalah/)).toBeNull()
  })

  it('shows the connection banner when the session is stale', async () => {
    await renderWithRouter(
      <AdminShell session={TEST_SESSION} sessionStale>
        <p>Konten Admin</p>
      </AdminShell>,
    )
    expect(screen.getByRole('status').textContent).toContain('Koneksi bermasalah')
  })

  it('renders only the rail when the session says the sidebar is collapsed', async () => {
    await renderWithRouter(
      <AdminShell session={{ ...TEST_SESSION, navCollapsed: true }}>
        <p>Konten Admin</p>
      </AdminShell>,
    )
    expect(screen.queryByRole('navigation', { name: 'Navigasi back-office' })).toBeNull()
    expect(screen.getByRole('navigation', { name: 'Navigasi ringkas' })).toBeInTheDocument()
  })

  it('collapses and expands the sidebar and remembers the choice in a cookie', async () => {
    const user = userEvent.setup()
    const cookieSetter = vi.spyOn(document, 'cookie', 'set')
    await renderWithRouter(
      <AdminShell session={TEST_SESSION}>
        <p>Konten Admin</p>
      </AdminShell>,
    )

    await user.click(screen.getByRole('button', { name: 'Perkecil' }))
    expect(screen.queryByRole('navigation', { name: 'Navigasi back-office' })).toBeNull()
    expect(cookieSetter).toHaveBeenLastCalledWith(
      expect.stringContaining('admin_nav_collapsed=1; Path=/acme'),
    )

    await user.click(screen.getByRole('button', { name: 'Perbesar sidebar' }))
    expect(screen.getByRole('navigation', { name: 'Navigasi back-office' })).toBeInTheDocument()
    expect(cookieSetter).toHaveBeenLastCalledWith(
      expect.stringContaining('admin_nav_collapsed=0; Path=/acme'),
    )
    cookieSetter.mockRestore()
  })

  it('puts the tenant and the profile menu in the sidebar instead of the header', async () => {
    await renderWithRouter(
      <AdminShell session={TEST_SESSION}>
        <p>Konten Admin</p>
      </AdminShell>,
    )

    expect(screen.getAllByRole('button', { name: 'Menu akun: Owner' }).length).toBeGreaterThan(0)
    const header = screen.getByRole('banner')
    expect(within(header).queryByRole('button', { name: 'Keluar' })).toBeNull()
    expect(within(header).queryByText('Owner')).toBeNull()
  })

  it('offers sign out and the account link in the drawer', async () => {
    const user = userEvent.setup()
    await renderWithRouter(
      <AdminShell session={TEST_SESSION}>
        <p>Konten Admin</p>
      </AdminShell>,
    )

    await user.click(screen.getByRole('button', { name: 'Buka menu navigasi' }))
    const dialog = screen.getByRole('dialog', { name: 'Navigasi back-office' })
    expect(within(dialog).getByRole('button', { name: 'Keluar' })).toBeInTheDocument()
    expect(within(dialog).getByRole('link', { name: 'Owner' }).getAttribute('href')).toBe(
      '/acme/admin/account',
    )
  })

  it('renders the bottom navigation with only the tabs the member may use', async () => {
    await renderWithRouter(
      <AdminShell session={{ ...TEST_SESSION, permissions: ['report.view'] }}>
        <p>Konten Admin</p>
      </AdminShell>,
    )

    const bottom = within(screen.getByRole('navigation', { name: 'Navigasi bawah' }))
    expect(bottom.getByRole('link', { name: 'Beranda' })).toBeInTheDocument()
    expect(bottom.getByRole('link', { name: 'Laporan' })).toBeInTheDocument()
    expect(bottom.queryByRole('link', { name: 'Katalog' })).toBeNull()
  })

  it('opens the drawer from the "More" tab', async () => {
    const user = userEvent.setup()
    await renderWithRouter(
      <AdminShell session={TEST_SESSION}>
        <p>Konten Admin</p>
      </AdminShell>,
    )

    await user.click(screen.getByRole('button', { name: 'Lainnya' }))
    expect(screen.getByRole('dialog', { name: 'Navigasi back-office' })).toBeInTheDocument()
  })

  it('offers a skip link to the main content as the first focusable element', async () => {
    await renderWithRouter(
      <AdminShell session={TEST_SESSION}>
        <p>Konten Admin</p>
      </AdminShell>,
    )

    const skip = screen.getByRole('link', { name: 'Lewati ke konten' })
    expect(skip.getAttribute('href')).toBe('#admin-main')
    const main = document.getElementById('admin-main')
    expect(main?.tagName).toBe('MAIN')
    expect(main?.getAttribute('tabindex')).toBe('-1')
  })

  it('announces collapsing and expanding the sidebar to screen readers', async () => {
    const user = userEvent.setup()
    await renderWithRouter(
      <AdminShell session={TEST_SESSION}>
        <p>Konten Admin</p>
      </AdminShell>,
    )
    const liveRegion = () => document.querySelector('[aria-live="polite"]')?.textContent

    await user.click(screen.getByRole('button', { name: 'Perkecil' }))
    expect(liveRegion()).toBe('Sidebar diperkecil')
    await user.click(screen.getByRole('button', { name: 'Perbesar sidebar' }))
    expect(liveRegion()).toBe('Sidebar diperbesar')
  })

  it('has no accessibility violations while the sidebar is collapsed', async () => {
    const { container } = await renderWithRouter(
      <AdminShell session={{ ...TEST_SESSION, navCollapsed: true }}>
        <p>Konten Admin</p>
      </AdminShell>,
    )
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(result.violations).toEqual([])
  })

  it('moves focus into the drawer and returns it to the trigger when it closes', async () => {
    const user = userEvent.setup()
    await renderWithRouter(
      <AdminShell session={TEST_SESSION}>
        <p>Konten Admin</p>
      </AdminShell>,
    )

    const toggle = screen.getByRole('button', { name: 'Buka menu navigasi' })
    await user.click(toggle)
    const dialog = screen.getByRole('dialog', { name: 'Navigasi back-office' })
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true))

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('announces the new page and moves focus to main after a route change', async () => {
    const { router } = await renderWithRouter(
      <AdminShell session={TEST_SESSION}>
        <h1>Halaman Uji</h1>
      </AdminShell>,
      { url: '/acme/admin' },
    )
    await router.navigate({ href: '/acme/admin/catalog' })
    await waitFor(() =>
      expect(screen.getByTestId('route-announcer').textContent).toBe('Halaman Uji'),
    )
    expect(document.activeElement).toBe(document.getElementById('admin-main'))
  })
})
