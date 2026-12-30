// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { ShowInactiveOutlets, useVisibleOutlets } from './inactive-outlets'
import '~/i18n'

const OUTLETS = [
  { id: '1', name: 'Aktif', isActive: true },
  { id: '2', name: 'Tutup', isActive: false },
]

function Demo() {
  const shown = useVisibleOutlets(OUTLETS)
  return (
    <div>
      <ShowInactiveOutlets state={shown} />
      <ul>
        {shown.visible.map((o) => (
          <li key={o.id}>{o.name}</li>
        ))}
      </ul>
    </div>
  )
}

afterEach(cleanup)

describe('useVisibleOutlets / ShowInactiveOutlets', () => {
  it('hides inactive outlets until toggled on', async () => {
    const user = userEvent.setup()
    render(<Demo />)

    expect(screen.getByText('Aktif')).toBeInTheDocument()
    expect(screen.queryByText('Tutup')).toBeNull()

    await user.click(screen.getByRole('switch'))
    expect(screen.getByText('Aktif')).toBeInTheDocument()
    expect(screen.getByText('Tutup')).toBeInTheDocument()
  })
})
