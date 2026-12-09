// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { useTenantNavigate } from '~/hooks/use-tenant-navigate'
import { renderWithRouter } from '../../../tests/helpers/render-with-router'
import { TenantLink, TenantPathLink } from './TenantLink'

afterEach(() => {
  cleanup()
})

describe('TenantLink', () => {
  it('inherits the tenant param and writes search into the href', async () => {
    await renderWithRouter(
      <TenantLink to="/$tenant/admin/catalog" search={{ page: 2 }}>
        Katalog
      </TenantLink>,
    )
    expect(screen.getByRole('link', { name: 'Katalog' })).toHaveAttribute(
      'href',
      '/acme/admin/catalog?page=2',
    )
  })

  it('navigates on click without a document reload', async () => {
    const user = userEvent.setup()
    const { router } = await renderWithRouter(
      <TenantLink to="/$tenant/admin/catalog">Katalog</TenantLink>,
    )
    await user.click(screen.getByRole('link', { name: 'Katalog' }))
    expect(router.state.location.pathname).toBe('/acme/admin/catalog')
  })
})

describe('TenantPathLink', () => {
  it('builds the href from a path below the slug', async () => {
    await renderWithRouter(<TenantPathLink path="/admin/users">Pengguna</TenantPathLink>)
    expect(screen.getByRole('link', { name: 'Pengguna' })).toHaveAttribute(
      'href',
      '/acme/admin/users',
    )
  })

  it('forwards aria and class attributes to the anchor', async () => {
    await renderWithRouter(
      <TenantPathLink path="/admin" aria-current="page" className="x-class">
        Beranda
      </TenantPathLink>,
    )
    const link = screen.getByRole('link', { name: 'Beranda' })
    expect(link).toHaveAttribute('aria-current', 'page')
    expect(link).toHaveClass('x-class')
  })

  it('writes search into the href', async () => {
    await renderWithRouter(
      <TenantPathLink path="/admin/catalog" search={{ q: 'abc' }}>
        Cari
      </TenantPathLink>,
    )
    expect(screen.getByRole('link', { name: 'Cari' })).toHaveAttribute(
      'href',
      '/acme/admin/catalog?q=abc',
    )
  })
})

describe('useTenantNavigate', () => {
  function GoButton() {
    const navigate = useTenantNavigate()
    return (
      <button type="button" onClick={() => void navigate({ to: '/$tenant/admin/settings' })}>
        Pergi
      </button>
    )
  }

  it('navigates to an absolute tenant route', async () => {
    const user = userEvent.setup()
    const { router } = await renderWithRouter(<GoButton />)
    await user.click(screen.getByRole('button', { name: 'Pergi' }))
    expect(router.state.location.pathname).toBe('/acme/admin/settings')
  })
})
