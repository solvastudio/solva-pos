// @vitest-environment jsdom
import '~/i18n'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { ToastProvider, useToast } from './Toast'

function Trigger() {
  const toast = useToast()
  return (
    <button type="button" onClick={() => toast.show({ tone: 'info', message: 'Halo' })}>
      Tampil
    </button>
  )
}

afterEach(() => {
  cleanup()
})

describe('ToastProvider position', () => {
  it('uses bottom-4 by default', async () => {
    const user = userEvent.setup()
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    )
    await user.click(screen.getByRole('button', { name: 'Tampil' }))
    expect(screen.getByRole('status').parentElement?.className).toContain('bottom-4')
  })

  it('accepts a custom bottom class', async () => {
    const user = userEvent.setup()
    render(
      <ToastProvider bottomClassName="bottom-bottomnav pb-2 md:bottom-4 md:pb-0">
        <Trigger />
      </ToastProvider>,
    )
    await user.click(screen.getByRole('button', { name: 'Tampil' }))
    const className = screen.getByRole('status').parentElement?.className ?? ''
    expect(className).toContain('bottom-bottomnav')
    expect(className).not.toMatch(/(^|\s)bottom-4(\s|$)/)
  })
})
