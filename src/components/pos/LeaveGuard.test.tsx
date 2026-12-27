// @vitest-environment jsdom
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeLocale } from '~/i18n'
import { renderWithRouter } from '../../../tests/helpers/render-with-router'
import { LeaveGuard, leaveAfterConfirm } from './LeaveGuard'

beforeEach(async () => {
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('LeaveGuard', () => {
  it('asks before leaving with input, and never holds back the lock screen', async () => {
    const user = userEvent.setup()
    const { history } = await renderWithRouter(<LeaveGuard when body="Payments will be lost." />, {
      url: '/acme/pos/cash',
    })

    act(() => history.push('/acme/pos/history'))
    await user.click(await screen.findByRole('button', { name: 'Stay here' }))
    expect(history.location.pathname).toBe('/acme/pos/cash')

    act(() => history.push('/acme/pos/login'))
    await waitFor(() => expect(history.location.pathname).toBe('/acme/pos/login'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('asks before a session-ending button too, and runs it only after confirming', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<LeaveGuard when body="x" />, { url: '/acme/pos/cash' })
    const leave = vi.fn()

    act(() => leaveAfterConfirm(leave))
    await user.click(await screen.findByRole('button', { name: 'Stay here' }))
    expect(leave).not.toHaveBeenCalled()

    act(() => leaveAfterConfirm(leave))
    await user.click(await screen.findByRole('button', { name: 'Discard' }))
    expect(leave).toHaveBeenCalledOnce()
  })

  it('runs a session-ending button at once when there is nothing to lose', () => {
    const leave = vi.fn()
    leaveAfterConfirm(leave)
    expect(leave).toHaveBeenCalledOnce()
  })

  it('leaves after the user confirms', async () => {
    const user = userEvent.setup()
    const { history } = await renderWithRouter(<LeaveGuard when body="x" />, { url: '/acme/pos/cash' })

    act(() => history.push('/acme/pos/history'))
    await user.click(await screen.findByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(history.location.pathname).toBe('/acme/pos/history'))
  })
})
