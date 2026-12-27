// @vitest-environment jsdom
import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderWithRouter } from '../../tests/helpers/render-with-router'
import { useGoBack } from './use-return-to'

function BackButton() {
  const goBack = useGoBack('acme')
  return (
    <button type="button" onClick={() => goBack('/pos/sell')}>
      back
    </button>
  )
}

function stubNavigation(paths: string[]) {
  vi.stubGlobal('navigation', {
    currentEntry: { index: paths.length - 1 },
    entries: () => paths.map((p) => ({ url: `https://pos.test${p}` })),
  })
}

afterEach(() => vi.unstubAllGlobals())

describe('useGoBack', () => {
  it('steps back to the previous POS screen, but not into an earlier staff session', async () => {
    const { router } = await renderWithRouter(<BackButton />, { url: '/acme/pos/shift/open' })
    const back = vi.spyOn(router.history, 'back').mockImplementation(() => undefined)
    stubNavigation(['/acme/pos/more', '/acme/pos/shift/open'])

    fireEvent.click(screen.getByRole('button', { name: 'back' }))
    expect(back).toHaveBeenCalledTimes(1)

    // The login screen marks the entry it creates: the same history must not be walked back.
    act(() => router.history.replace('/acme/pos/shift/open', { freshSession: true }))
    stubNavigation(['/acme/pos/more', '/acme/pos/shift/open'])
    fireEvent.click(screen.getByRole('button', { name: 'back' }))

    expect(back).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/acme/pos/sell'))
  })
})
