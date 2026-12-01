// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeLocale } from '~/i18n'
import { buildAdminCrumbs } from '~/lib/admin-nav/breadcrumb'

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
}))

import { AdminBreadcrumb } from './AdminBreadcrumb'

beforeEach(async () => {
  await changeLocale('id-ID')
})

afterEach(() => {
  cleanup()
})

const detailCrumbs = buildAdminCrumbs({
  pathname: '/acme/admin/catalog/abc-123',
  slug: 'acme',
  permissions: ['catalog.view'],
  entityLabel: 'Kopi Susu',
})

describe('AdminBreadcrumb', () => {
  it('renders nothing when there are no crumbs', () => {
    const { container } = render(<AdminBreadcrumb crumbs={[]} slug="acme" />)
    expect(container.firstChild).toBeNull()
  })

  it('renders the group as text, the parent as a link and marks the current page', () => {
    render(<AdminBreadcrumb crumbs={detailCrumbs} slug="acme" />)

    expect(screen.getByRole('navigation', { name: 'Jejak halaman' })).toBeTruthy()
    expect(screen.getByText('Katalog dan stok').closest('a')).toBeNull()
    const parentLinks = screen.getAllByRole('link', { name: /Produk & Katalog/ })
    expect(parentLinks.length).toBeGreaterThan(0)
    for (const link of parentLinks) {
      expect(link.getAttribute('href')).toBe('/acme/admin/catalog')
    }
    expect(screen.getByText('Kopi Susu').getAttribute('aria-current')).toBe('page')
  })

  it('has no accessibility violations', async () => {
    const { container } = render(<AdminBreadcrumb crumbs={detailCrumbs} slug="acme" />)
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(result.violations).toEqual([])
  })
})
