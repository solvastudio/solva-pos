// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../tests/helpers/render-with-router'
import { NoAdminAccess } from './NoAdminAccess'

beforeEach(async () => {
  await changeLocale('id-ID')
})

afterEach(() => {
  cleanup()
})

describe('NoAdminAccess', () => {
  it('explains the situation and links to the cashier terminal', async () => {
    await renderWithRouter(<NoAdminAccess />)

    expect(screen.getByText('Peran Anda tidak memiliki menu back-office')).toBeTruthy()
    const link = screen.getByRole('link', { name: 'Buka Terminal Kasir' })
    expect(link.getAttribute('href')).toBe('/acme/pos')
  })

  it('has no accessibility violations', async () => {
    const { container } = await renderWithRouter(<NoAdminAccess />)
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(result.violations).toEqual([])
  })
})
