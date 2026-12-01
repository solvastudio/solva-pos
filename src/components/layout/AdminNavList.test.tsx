// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeLocale } from '~/i18n'
import type { PermissionCode } from '~/modules/identity/shared'

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
}))

import { adminNavGroupViews } from './admin-nav'
import { AdminNavList } from './AdminNavList'

const PERMISSIONS: PermissionCode[] = ['report.view', 'catalog.view']

beforeEach(async () => {
  await changeLocale('id-ID')
})

afterEach(() => {
  cleanup()
})

describe('AdminNavList', () => {
  it('renders groups with headings and marks only the active item', () => {
    render(
      <AdminNavList
        label="Navigasi"
        groups={adminNavGroupViews(PERMISSIONS)}
        pathname="/acme/admin/catalog/new"
        slug="acme"
      />,
    )

    expect(screen.getByText('Laporan')).toBeInTheDocument()
    expect(screen.getByText('Katalog dan stok')).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Produk & Katalog' }).getAttribute('aria-current'),
    ).toBe('page')
    expect(
      screen.getByRole('link', { name: 'Laporan Penjualan' }).getAttribute('aria-current'),
    ).toBeNull()
  })

  it('calls onNavigate when a link is clicked', async () => {
    const user = userEvent.setup()
    const onNavigate = vi.fn()
    render(
      <AdminNavList
        label="Navigasi"
        groups={adminNavGroupViews(PERMISSIONS)}
        pathname="/acme/admin"
        slug="acme"
        onNavigate={onNavigate}
      />,
    )

    await user.click(screen.getByRole('link', { name: 'Laporan Penjualan' }))
    expect(onNavigate).toHaveBeenCalledTimes(1)
  })

  it('keeps heading ids unique when two lists are on the page', () => {
    const groups = adminNavGroupViews(PERMISSIONS)
    const { container } = render(
      <>
        <AdminNavList label="Navigasi" groups={groups} pathname="/acme/admin" slug="acme" />
        <AdminNavList label="Navigasi ringkas" groups={groups} pathname="/acme/admin" slug="acme" />
      </>,
    )

    const ids = Array.from(container.querySelectorAll('[id]')).map((el) => el.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('names the navigation landmark with the given label', () => {
    render(
      <AdminNavList
        label="Navigasi ringkas"
        groups={adminNavGroupViews(PERMISSIONS)}
        pathname="/acme/admin"
        slug="acme"
      />,
    )
    expect(screen.getByRole('navigation', { name: 'Navigasi ringkas' })).toBeInTheDocument()
  })

  it('renders the rail variant with screen-reader-only group headings', () => {
    render(
      <AdminNavList
        label="Navigasi ringkas"
        groups={adminNavGroupViews(PERMISSIONS)}
        pathname="/acme/admin"
        slug="acme"
        variant="rail"
      />,
    )
    expect(screen.getByText('Laporan').className).toContain('sr-only')
    const link = screen.getByRole('link', { name: 'Laporan Penjualan' })
    expect(link.className).toContain('flex-col')
    expect(link.textContent).toBe('Penjualan')
  })

  it('scrolls the current item into view', () => {
    const scrollSpy = vi.spyOn(Element.prototype, 'scrollIntoView')
    render(
      <AdminNavList
        label="Navigasi"
        groups={adminNavGroupViews(PERMISSIONS)}
        pathname="/acme/admin/catalog"
        slug="acme"
      />,
    )
    expect(scrollSpy).toHaveBeenCalledWith({ block: 'nearest' })
    scrollSpy.mockRestore()
  })

  it('does not scroll when no item is current', () => {
    const scrollSpy = vi.spyOn(Element.prototype, 'scrollIntoView')
    render(
      <AdminNavList
        label="Navigasi"
        groups={adminNavGroupViews(PERMISSIONS)}
        pathname="/acme/admin/zzz"
        slug="acme"
      />,
    )
    expect(scrollSpy).not.toHaveBeenCalled()
    scrollSpy.mockRestore()
  })
})
