// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { changeLocale } from '~/i18n'
import { QTY_INPUT_INVALID, QtyInput } from './QtyInput'

function StatefulQty({ initial = '', onSpy }: { initial?: string; onSpy: (v: string) => void }) {
  const [val, setVal] = useState(initial)
  return (
    <QtyInput
      ariaLabel="Kuantitas"
      value={val}
      onChange={(next) => {
        onSpy(next)
        setVal(next)
      }}
    />
  )
}

afterEach(() => {
  cleanup()
})

describe('QtyInput (CMP-03, BR-I18N-006)', () => {
  it('parses id-ID decimal comma, formats thousands on blur, flags wrong separator, clears on empty, and reacts to prop updates', async () => {
    await changeLocale('id-ID')
    const spy = vi.fn()
    render(<StatefulQty onSpy={spy} />)
    const input = screen.getByLabelText('Kuantitas') as HTMLInputElement

    // 1. 1,5 -> onChange('1.5'), blur displays 1,5
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '1,5' } })
    expect(spy).toHaveBeenLastCalledWith('1.5')
    fireEvent.blur(input)
    expect(input.value).toBe('1,5')

    // 2. 1.500 -> onChange('1500'), blur displays 1.500
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '1.500' } })
    expect(spy).toHaveBeenLastCalledWith('1500')
    fireEvent.blur(input)
    expect(input.value).toBe('1.500')

    // 3. 1.5 in id-ID -> QTY_INPUT_INVALID, dotDecimal message, aria-invalid="true", keeps typed text on blur
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '1.5' } })
    expect(spy).toHaveBeenLastCalledWith(QTY_INPUT_INVALID)
    expect(screen.getByText('Gunakan koma untuk desimal (mis. 1,5).')).toBeTruthy()
    expect(input.getAttribute('aria-invalid')).toBe('true')
    fireEvent.blur(input)
    expect(input.value).toBe('1.5')

    // 5. Clear -> onChange(''), no error message
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '' } })
    expect(spy).toHaveBeenLastCalledWith('')
    expect(screen.queryByText('Gunakan koma untuk desimal (mis. 1,5).')).toBeNull()
    fireEvent.blur(input)

    // 4. en-US: 1,5 -> dotDecimal in English
    cleanup()
    await changeLocale('en-US')
    const spyEn = vi.fn()
    const { rerender } = render(<QtyInput ariaLabel="Qty" value="1" onChange={spyEn} />)
    const inputEn = screen.getByLabelText('Qty') as HTMLInputElement
    expect(inputEn.value).toBe('1')

    // 6. Prop value updated externally when unfocused
    rerender(<QtyInput ariaLabel="Qty" value="2" onChange={spyEn} />)
    expect(inputEn.value).toBe('2')

    fireEvent.focus(inputEn)
    fireEvent.change(inputEn, { target: { value: '1,5' } })
    expect(screen.getByText('Use a dot for decimals (e.g. 1.5).')).toBeTruthy()

    // readOnly forwards attribute
    rerender(<QtyInput ariaLabel="ReadonlyQty" value="3" readOnly onChange={spyEn} />)
    expect((screen.getByLabelText('ReadonlyQty') as HTMLInputElement).hasAttribute('readonly')).toBe(true)
  })
})
