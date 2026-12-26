// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { renderWithRouter } from '../../../tests/helpers/render-with-router'
import { NavTabs } from './NavTabs'

afterEach(() => {
  cleanup()
})

const ITEMS = [
  { id: 'a', label: 'First', path: '/admin/stock/documents/receipts' },
  { id: 'b', label: 'Second', path: '/admin/stock/documents/transfers', badge: 3 },
] as const

describe('NavTabs', () => {
  it('renders real links below the tenant slug', async () => {
    await renderWithRouter(<NavTabs items={ITEMS} activeId="a" ariaLabel="Documents" />)
    expect(screen.getByRole('link', { name: 'First' }).getAttribute('href')).toBe(
      '/acme/admin/stock/documents/receipts',
    )
    expect(screen.getByRole('link', { name: /Second/ }).getAttribute('href')).toBe(
      '/acme/admin/stock/documents/transfers',
    )
  })

  it('adds the search params of an item to its link and leaves out undefined ones', async () => {
    await renderWithRouter(
      <NavTabs
        items={[{ ...ITEMS[0], search: { from: '2026-12-01', to: undefined } }]}
        activeId="a"
        ariaLabel="Documents"
      />,
    )
    expect(screen.getByRole('link', { name: 'First' }).getAttribute('href')).toBe(
      '/acme/admin/stock/documents/receipts?from=2026-12-01',
    )
  })

  it('marks only the active item with aria-current', async () => {
    await renderWithRouter(<NavTabs items={ITEMS} activeId="b" ariaLabel="Documents" />)
    expect(screen.getByRole('link', { name: 'First' }).getAttribute('aria-current')).toBeNull()
    expect(screen.getByRole('link', { name: /Second/ }).getAttribute('aria-current')).toBe('page')
  })

  it('labels the navigation landmark and shows a badge', async () => {
    await renderWithRouter(<NavTabs items={ITEMS} activeId={null} ariaLabel="Documents" />)
    expect(screen.getByRole('navigation', { name: 'Documents' })).toBeTruthy()
    expect(screen.getByText('3')).toBeTruthy()
  })
})
