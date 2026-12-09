// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../tests/helpers/render-with-router'
import { BackLink } from './BackLink'

beforeEach(async () => {
  await changeLocale('id-ID')
})

afterEach(() => {
  cleanup()
})

const TENANT = { id: 'T1', slug: 'acme', name: 'Acme' }

describe('BackLink', () => {
  it('links to the page in `back` with its search', async () => {
    await renderWithRouter(
      <BackLink back="/acme/admin/catalog?page=2&q=kopi" fallback="/admin/catalog" />,
      { url: '/acme/admin/catalog/p1', tenant: TENANT },
    )
    const link = screen.getByRole('link', { name: 'Kembali' })
    // `renderWithRouter` uses TanStack's default search serializer (not the app string-only one), so numeric string `'2'` is JSON-quoted.
    expect(link.getAttribute('href')).toBe('/acme/admin/catalog?page=%222%22&q=kopi')
  })

  it('uses the fallback when `back` is missing', async () => {
    await renderWithRouter(<BackLink back={undefined} fallback="/admin/catalog" />, {
      url: '/acme/admin/catalog/p1',
      tenant: TENANT,
    })
    expect(screen.getByRole('link', { name: 'Kembali' }).getAttribute('href')).toBe(
      '/acme/admin/catalog',
    )
  })

  it('ignores an unsafe `back` and uses the fallback', async () => {
    await renderWithRouter(
      <BackLink back="https://evil.example/acme/admin" fallback="/admin/catalog" />,
      { url: '/acme/admin/catalog/p1', tenant: TENANT },
    )
    expect(screen.getByRole('link', { name: 'Kembali' }).getAttribute('href')).toBe(
      '/acme/admin/catalog',
    )
  })
})
