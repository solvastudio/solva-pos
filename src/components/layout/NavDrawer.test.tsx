// @vitest-environment jsdom
import '~/i18n'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NavDrawer } from './NavDrawer'

afterEach(() => {
  cleanup()
})

describe('NavDrawer', () => {
  it('renders nothing while closed', () => {
    render(
      <NavDrawer open={false} onOpenChange={vi.fn()} title="Navigasi back-office">
        <p>Isi drawer</p>
      </NavDrawer>,
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('renders a named dialog with its children when open', () => {
    render(
      <NavDrawer open onOpenChange={vi.fn()} title="Navigasi back-office" id="admin-nav-drawer">
        <p>Isi drawer</p>
      </NavDrawer>,
    )
    const dialog = screen.getByRole('dialog', { name: 'Navigasi back-office' })
    expect(dialog).toBeInTheDocument()
    expect(dialog.getAttribute('id')).toBe('admin-nav-drawer')
    expect(screen.getByText('Isi drawer')).toBeInTheDocument()
  })

  it('asks to close on Escape and on the close button', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    render(
      <NavDrawer open onOpenChange={onOpenChange} title="Navigasi back-office">
        <p>Isi drawer</p>
      </NavDrawer>,
    )

    await user.keyboard('{Escape}')
    expect(onOpenChange).toHaveBeenCalledWith(false)

    onOpenChange.mockClear()
    await user.click(screen.getByRole('button', { name: /tutup|close/i }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
