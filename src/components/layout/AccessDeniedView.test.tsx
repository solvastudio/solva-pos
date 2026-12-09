// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../tests/helpers/render-with-router'
import { AccessDeniedView } from './AccessDeniedView'

beforeEach(async () => {
  await changeLocale('id-ID')
})

afterEach(() => {
  cleanup()
})

describe('AccessDeniedView', () => {
  it('shows the title, the action sentence and the dashboard link', async () => {
    await renderWithRouter(<AccessDeniedView refId={null} />)

    expect(screen.getByRole('heading', { name: 'Akses ditolak' })).toBeTruthy()
    expect(
      screen.getByText('Peran Anda tidak memiliki akses ke halaman ini. Hubungi pemilik atau manager.'),
    ).toBeTruthy()
    const link = screen.getByRole('link', { name: 'Kembali ke Beranda' })
    expect(link.getAttribute('href')).toBe('/acme/admin')
    expect(screen.queryByTestId('error-code-value')).toBeNull()
  })

  it('renders the public code when a reference is present', async () => {
    await renderWithRouter(<AccessDeniedView refId="20261201-101500-ab12c" />)

    expect(screen.getByTestId('error-code-value').textContent).toBe(
      'ADMIN_ACCESS_DENIED#20261201-101500-ab12c',
    )
  })

  it('has no accessibility violations', async () => {
    const { container } = await renderWithRouter(
      <AccessDeniedView refId="20261201-101500-ab12c" />,
    )
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(result.violations).toEqual([])
  })
})
