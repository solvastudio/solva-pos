// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { changeLocale } from '~/i18n'
import { DateInput } from './DateInput'

function Controlled({ initial, onChange }: { initial: string; onChange: (v: string) => void }) {
  const [value, setValue] = useState(initial)
  return (
    <DateInput
      ariaLabel="Tanggal"
      value={value}
      onChange={(v) => {
        setValue(v)
        onChange(v)
      }}
    />
  )
}

afterEach(() => {
  cleanup()
})

describe('DateInput', () => {
  it('displays YYYY-MM-DD in UI locale, commits valid input, rejects invalid dates, and clears on empty', async () => {
    await changeLocale('id-ID')
    const onChange = vi.fn()
    render(<Controlled initial="2026-11-17" onChange={onChange} />)

    const input = screen.getByLabelText('Tanggal') as HTMLInputElement
    expect(input.value).toBe('17/11/2026')

    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '5/2/2026' } })
    fireEvent.blur(input)
    expect(onChange).toHaveBeenLastCalledWith('2026-02-05')

    onChange.mockClear()
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '31/02/2026' } })
    fireEvent.blur(input)
    // The rejected text stays for fixing, and the previous date is no longer used.
    expect(onChange).toHaveBeenLastCalledWith('')
    expect(input.value).toBe('31/02/2026')
    expect(screen.getByText('Tanggal tidak valid.')).toBeTruthy()

    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.blur(input)
    expect(onChange).toHaveBeenLastCalledWith('')
  })

  it('commits on Enter so a form submit sees the typed date, and blocks the submit when it is invalid', async () => {
    await changeLocale('id-ID')
    const onChange = vi.fn()
    render(<DateInput ariaLabel="Tanggal" value="" onChange={onChange} />)
    const input = screen.getByLabelText('Tanggal') as HTMLInputElement

    fireEvent.change(input, { target: { value: '5/2/2026' } })
    expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(true)
    expect(onChange).toHaveBeenLastCalledWith('2026-02-05')

    fireEvent.change(input, { target: { value: '99/99/2026' } })
    expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(false)
  })
})
