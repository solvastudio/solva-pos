// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../tests/helpers/render-with-router'
import { adminNavGroupViews } from './admin-nav'
import { AdminSidebar } from './AdminSidebar'

const groups = adminNavGroupViews(['report.view', 'catalog.view'])

async function renderSidebar(collapsed: boolean, onToggle = vi.fn()) {
  const view = await renderWithRouter(
    <AdminSidebar
      groups={groups}
      pathname="/acme/admin"
      slug="acme"
      tenantName="Acme Coffee"
      displayName="Owner"
      roles={['OWNER']}
      collapsed={collapsed}
      onToggleCollapsed={onToggle}
    />,
  )
  return { onToggle, ...view }
}

beforeEach(async () => {
  await changeLocale('id-ID')
})

afterEach(() => {
  cleanup()
})

describe('AdminSidebar', () => {
  it('renders the full sidebar and the rail while expanded', async () => {
    await renderSidebar(false)
    expect(screen.getByRole('navigation', { name: 'Navigasi back-office' })).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Navigasi ringkas' })).toBeInTheDocument()
    const collapseBtn = screen.getByRole('button', { name: 'Perkecil' })
    expect(collapseBtn).toBeInTheDocument()
    expect(collapseBtn.textContent).toBe('')
    expect(screen.queryByRole('button', { name: 'Perbesar sidebar' })).toBeNull()
  })

  it('renders only the rail with an expand button while collapsed', async () => {
    await renderSidebar(true)
    expect(screen.queryByRole('navigation', { name: 'Navigasi back-office' })).toBeNull()
    expect(screen.getByRole('navigation', { name: 'Navigasi ringkas' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Perbesar sidebar' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Perkecil' })).toBeNull()
  })

  it('asks to toggle from the collapse and the expand buttons', async () => {
    const user = userEvent.setup()
    const expanded = await renderSidebar(false)
    await user.click(screen.getByRole('button', { name: 'Perkecil' }))
    expect(expanded.onToggle).toHaveBeenCalledTimes(1)
    expanded.unmount()

    const collapsed = await renderSidebar(true)
    await user.click(screen.getByRole('button', { name: 'Perbesar sidebar' }))
    expect(collapsed.onToggle).toHaveBeenCalledTimes(1)
  })

  it('has no accessibility violations in either state', async () => {
    for (const collapsed of [false, true]) {
      const { container, unmount } = await renderSidebar(collapsed)
      const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
      expect(result.violations).toEqual([])
      unmount()
    }
  })

  it('places the profile menu in both the full sidebar and the rail', async () => {
    await renderSidebar(false)
    expect(screen.getAllByRole('button', { name: 'Menu akun: Owner' })).toHaveLength(2)
    await renderSidebar(true)
    expect(screen.getAllByRole('button', { name: 'Menu akun: Owner' })).toHaveLength(3)
  })
})
