// @vitest-environment jsdom
import '~/i18n'
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderWithRouter } from '../../../tests/helpers/render-with-router'

const signOut = vi.hoisted(() => vi.fn())

vi.mock('./use-admin-sign-out', () => ({
  useAdminSignOut: () => ({ signingOut: false, signOut }),
}))

import { ProfileMenu } from './ProfileMenu'

afterEach(() => {
  cleanup()
  signOut.mockClear()
})

describe('ProfileMenu', () => {
  it('shows the name, the roles and an accessible trigger label in the full variant', async () => {
    await renderWithRouter(
      <ProfileMenu displayName="Owner" roles={['OWNER']} slug="acme" variant="full" />,
    )
    const trigger = screen.getByRole('button', { name: 'Menu akun: Owner' })
    expect(trigger).toBeInTheDocument()
    expect(trigger.textContent).toContain('Owner')
    expect(trigger.textContent).toContain('OWNER')
  })

  it('shows only the avatar initials in the rail variant', async () => {
    await renderWithRouter(
      <ProfileMenu displayName="Rama Andika" roles={['OWNER']} slug="acme" variant="rail" />,
    )
    const trigger = screen.getByRole('button', { name: 'Menu akun: Rama Andika' })
    expect(trigger.textContent).toBe('RA')
  })

  it('offers the account link and signs out from the menu', async () => {
    const user = userEvent.setup()
    await renderWithRouter(
      <ProfileMenu displayName="Owner" roles={[]} slug="acme" variant="full" />,
    )

    await user.click(screen.getByRole('button', { name: 'Menu akun: Owner' }))
    const account = await screen.findByRole('menuitem', { name: 'Akun' })
    expect(account.getAttribute('href')).toBe('/acme/admin/account')

    await user.click(screen.getByRole('menuitem', { name: 'Keluar' }))
    expect(signOut).toHaveBeenCalledTimes(1)
  })

  it('has no accessibility violations while closed', async () => {
    const { container } = await renderWithRouter(
      <ProfileMenu displayName="Owner" roles={['OWNER']} slug="acme" variant="full" />,
    )
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(result.violations).toEqual([])
  })
})
