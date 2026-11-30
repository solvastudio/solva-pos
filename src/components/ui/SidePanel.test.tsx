// @vitest-environment jsdom
import '~/i18n'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SidePanel } from './SidePanel'

afterEach(() => {
  cleanup()
})

describe('components/ui SidePanel (CMP-38)', () => {
  it('1. renders nothing when open={false}', () => {
    render(
      <SidePanel open={false} onOpenChange={vi.fn()} title="Detail audit">
        <p>Body</p>
      </SidePanel>,
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('2-5. renders dialog with accessible title, children, Esc close, and close button', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    render(
      <SidePanel open onOpenChange={onOpenChange} title="Detail audit">
        <p>Rincian konten</p>
      </SidePanel>,
    )

    const dialog = screen.getByRole('dialog', { name: 'Detail audit' })
    expect(dialog).toBeInTheDocument()
    expect(screen.getByText('Rincian konten')).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(onOpenChange).toHaveBeenCalledWith(false)

    onOpenChange.mockClear()
    const closeBtn = screen.getByRole('button', { name: /tutup|close/i })
    await user.click(closeBtn)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
