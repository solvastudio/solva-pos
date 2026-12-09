// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link } from '@tanstack/react-router'
import { afterEach, describe, expect, it } from 'vitest'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { renderWithRouter } from '../../../tests/helpers/render-with-router'

afterEach(() => {
  cleanup()
})

function TenantProbe() {
  const { slug, name } = useCurrentTenant()
  return (
    <p>
      {slug}:{name}
    </p>
  )
}

describe('renderWithRouter', () => {
  it('renders the component with the tenant context', async () => {
    await renderWithRouter(<TenantProbe />)
    expect(screen.getByText('acme:Acme Coffee')).toBeInTheDocument()
  })

  it('starts at the given url', async () => {
    const { router } = await renderWithRouter(<TenantProbe />, {
      url: '/acme/admin/catalog?page=2',
    })
    expect(router.state.location.pathname).toBe('/acme/admin/catalog')
    expect(router.state.location.search).toEqual({ page: 2 })
  })

  it('builds typed link hrefs and navigates on click', async () => {
    const user = userEvent.setup()
    const { router } = await renderWithRouter(
      <Link to="/$tenant/admin/catalog" params={{ tenant: 'acme' }} search={{ page: 2 }}>
        Katalog
      </Link>,
    )
    const link = screen.getByRole('link', { name: 'Katalog' })
    expect(link).toHaveAttribute('href', '/acme/admin/catalog?page=2')
    await user.click(link)
    expect(router.state.location.pathname).toBe('/acme/admin/catalog')
  })
})
