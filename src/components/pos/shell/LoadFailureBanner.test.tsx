// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeLocale } from '~/i18n'
import { loadFailureStore, reportLoadFailure } from '~/pos/state/load-failure'
import { LoadFailureBanner } from './LoadFailureBanner'

vi.mock('@tanstack/react-router', () => ({
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ location: { pathname: '/t/pos/sell' } }),
}))

describe('LoadFailureBanner', () => {
  beforeEach(async () => {
    await changeLocale('en-US')
  })
  afterEach(() => {
    cleanup()
    loadFailureStore.setState({ refLocal: null })
  })

  it('stays hidden until a load fails, then offers a retry', () => {
    render(<LoadFailureBanner />)
    expect(screen.queryByRole('alert')).toBeNull()

    act(() => reportLoadFailure(new Error('DatabaseClosedError')))

    expect(screen.getByRole('alert')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
  })
})
