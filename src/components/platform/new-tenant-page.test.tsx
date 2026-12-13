// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Route } from '~/routes/platform/tenants.new'
import { renderWithRouter } from '../../../tests/helpers/render-with-router'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('create tenant form (DESIGN CMP-28)', () => {
  it('keeps the button enabled, then shows one message per bad field without sending', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ session: { email: 'op@example.test' } })))
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    const Page = Route.options.component!
    await renderWithRouter(<Page />)

    const submit = screen.getByRole('button', { name: /create tenant|buat tenant/i })
    expect(submit).toBeEnabled()
    await user.click(submit)

    for (const id of ['tenant-name', 'tenant-slug', 'owner-name', 'owner-email', 'tenant-business-type']) {
      expect(document.getElementById(id)).toHaveAttribute('aria-invalid', 'true')
      expect(document.getElementById(`${id}-error`)).not.toBeNull()
    }
    expect(document.activeElement?.id).toBe('tenant-name')

    // Messages follow the input once shown, and a malformed slug is reported as such.
    await user.type(document.getElementById('tenant-name')!, 'Toko Budi')
    await user.type(document.getElementById('tenant-slug')!, 'Ab')
    expect(document.getElementById('tenant-name-error')).toBeNull()
    expect(document.getElementById('tenant-slug-error')).not.toBeNull()

    await user.click(submit)
    expect(fetchMock).toHaveBeenCalledTimes(1) // the session check only
  })
})
