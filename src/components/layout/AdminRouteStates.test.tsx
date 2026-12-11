// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../tests/helpers/render-with-router'
import {
  AdminErrorView,
  AdminNotFoundView,
  AdminPendingView,
  AdminShellPendingView,
} from './AdminRouteStates'

beforeEach(async () => {
  await changeLocale('id-ID')
})

afterEach(() => {
  cleanup()
})

describe('AdminPendingView', () => {
  it('renders a busy skeleton on admin pages', async () => {
    const { container } = await renderWithRouter(<AdminPendingView />, {
      url: '/acme/admin/catalog',
    })
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull()
  })

  it('renders nothing on POS pages', async () => {
    const { container } = await renderWithRouter(<AdminPendingView />, {
      url: '/acme/pos/sell',
    })
    expect(container.querySelector('[aria-busy="true"]')).toBeNull()
  })

  it('renders nothing on the admin login page', async () => {
    const { container } = await renderWithRouter(<AdminPendingView />, {
      url: '/acme/admin/login',
    })
    expect(container.querySelector('[aria-busy="true"]')).toBeNull()
  })
})

describe('AdminShellPendingView', () => {
  it('draws the shell frame and announces loading once', async () => {
    const { container } = await renderWithRouter(<AdminShellPendingView />, {
      url: '/acme/admin',
    })
    expect(container.querySelector('.lg\\:w-sidebar')).not.toBeNull()
    expect(screen.getAllByText('Memuat…')).toHaveLength(1)
  })

  it('renders nothing on POS pages', async () => {
    const { container } = await renderWithRouter(<AdminShellPendingView />, {
      url: '/acme/pos/sell',
    })
    expect(container.firstElementChild).toBeNull()
  })
})

describe('AdminNotFoundView', () => {
  it('shows the not found message and a link back to the dashboard', async () => {
    await renderWithRouter(<AdminNotFoundView />)
    expect(screen.getByRole('heading', { name: 'Halaman tidak ditemukan' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Kembali ke Beranda' })).toHaveAttribute(
      'href',
      '/acme/admin',
    )
  })
})

describe('AdminErrorView', () => {
  it('shows the local error code and resets on retry', async () => {
    const user = userEvent.setup()
    const reset = vi.fn()
    await renderWithRouter(<AdminErrorView error={new Error('boom')} reset={reset} />)
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByTestId('error-code-value').textContent).toMatch(/^APP_ERROR#/)
    await user.click(screen.getByRole('button', { name: 'Coba lagi' }))
    expect(reset).toHaveBeenCalledTimes(1)
  })
})
