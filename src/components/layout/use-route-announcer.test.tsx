// @vitest-environment jsdom
import { cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { renderWithRouter } from '../../../tests/helpers/render-with-router'
import { useRouteAnnouncer } from './use-route-announcer'

afterEach(() => {
  cleanup()
})

function Page() {
  const message = useRouteAnnouncer('main')
  return (
    <>
      <div aria-live="polite" data-testid="live">
        {message}
      </div>
      <main id="main" tabIndex={-1}>
        <h1>Katalog</h1>
      </main>
    </>
  )
}

describe('useRouteAnnouncer', () => {
  it('announces and focuses main after a route change', async () => {
    const { router } = await renderWithRouter(<Page />, { url: '/acme/admin/prices' })
    expect(screen.getByTestId('live').textContent).toBe('')

    await router.navigate({ href: '/acme/admin/catalog' })

    await waitFor(() => expect(screen.getByTestId('live').textContent).toBe('Katalog'))
    expect(document.activeElement).toBe(document.getElementById('main'))
  })

  it('does not announce when only the search changes', async () => {
    const { router } = await renderWithRouter(<Page />, { url: '/acme/admin/catalog' })

    await router.navigate({ href: '/acme/admin/catalog?page=2' })

    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.getByTestId('live').textContent).toBe('')
    expect(document.activeElement).not.toBe(document.getElementById('main'))
  })
})
