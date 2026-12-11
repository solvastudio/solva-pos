// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TenantLink } from '~/components/layout/TenantLink'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../tests/helpers/render-with-router'
import { DirtyBlocker } from './DirtyBlocker'

beforeEach(async () => {
  await changeLocale('id-ID')
})

afterEach(() => {
  cleanup()
})

function Page({ dirty }: { dirty: boolean }) {
  return (
    <>
      <DirtyBlocker dirty={dirty} />
      <TenantLink to="/$tenant/admin/settings">Pengaturan</TenantLink>
    </>
  )
}

describe('DirtyBlocker', () => {
  it('lets navigation through when the form is clean', async () => {
    const user = userEvent.setup()
    const { router } = await renderWithRouter(<Page dirty={false} />, { url: '/acme/admin/catalog' })
    await user.click(screen.getByRole('link', { name: 'Pengaturan' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/acme/admin/settings'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('asks for confirmation when dirty and stays on cancel', async () => {
    const user = userEvent.setup()
    const { router } = await renderWithRouter(<Page dirty />, { url: '/acme/admin/catalog' })
    await user.click(screen.getByRole('link', { name: 'Pengaturan' }))
    expect(await screen.findByRole('alertdialog', { name: 'Perubahan belum disimpan' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Tetap di halaman ini' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(router.state.location.pathname).toBe('/acme/admin/catalog')
  })

  it('focuses the safe choice and ignores a click outside', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<Page dirty />, { url: '/acme/admin/catalog' })
    await user.click(screen.getByRole('link', { name: 'Pengaturan' }))
    const stay = await screen.findByRole('button', { name: 'Tetap di halaman ini' })
    await waitFor(() => expect(stay).toHaveFocus())
    // Radix starts listening for outside clicks one tick after the dialog mounts.
    await new Promise((resolve) => setTimeout(resolve, 0))
    fireEvent.pointerDown(document.body)
    fireEvent.click(document.body)
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
  })

  it('navigates after the member discards the changes', async () => {
    const user = userEvent.setup()
    const { router } = await renderWithRouter(<Page dirty />, { url: '/acme/admin/catalog' })
    await user.click(screen.getByRole('link', { name: 'Pengaturan' }))
    await user.click(await screen.findByRole('button', { name: 'Buang perubahan' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/acme/admin/settings'))
  })

  it('lets a same-page change through when only the page level is dirty', async () => {
    const { router } = await renderWithRouter(<DirtyBlocker dirty dirtyWithinPage={false} />, {
      url: '/acme/admin/catalog',
    })
    await router.navigate({ href: '/acme/admin/catalog?tab=prices' })
    await waitFor(() => expect(router.state.location.searchStr).toBe('?tab=prices'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('blocks a same-page change when dirtyWithinPage is set', async () => {
    const { router } = await renderWithRouter(<DirtyBlocker dirty dirtyWithinPage />, {
      url: '/acme/admin/catalog',
    })
    void router.navigate({ href: '/acme/admin/catalog?tab=prices' })
    expect(await screen.findByRole('alertdialog', { name: 'Perubahan belum disimpan' })).toBeInTheDocument()
    expect(router.state.location.searchStr).toBe('')
  })
})
