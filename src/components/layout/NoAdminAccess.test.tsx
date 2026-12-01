// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeLocale } from '~/i18n'

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
}))

import { NoAdminAccess } from './NoAdminAccess'

beforeEach(async () => {
  await changeLocale('id-ID')
})

afterEach(() => {
  cleanup()
})

describe('NoAdminAccess', () => {
  it('explains the situation and links to the cashier terminal', () => {
    render(<NoAdminAccess posHref="/acme/pos" />)

    expect(screen.getByText('Peran Anda tidak memiliki menu back-office')).toBeTruthy()
    const link = screen.getByRole('link', { name: 'Buka Terminal Kasir' })
    expect(link.getAttribute('href')).toBe('/acme/pos')
  })

  it('has no accessibility violations', async () => {
    const { container } = render(<NoAdminAccess posHref="/acme/pos" />)
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(result.violations).toEqual([])
  })
})
