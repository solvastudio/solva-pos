// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { changeLocale } from '~/i18n'
import type { DiscountKind } from './gr-form-state'
import { DiscountField } from './GrLineEditor'

afterEach(() => {
  cleanup()
})

let last: { kind: DiscountKind; pct: string; nominal: number | null } = { kind: 'NONE', pct: '', nominal: null }

function Harness() {
  const [kind, setKind] = useState<DiscountKind>('NONE')
  const [pct, setPct] = useState('')
  const [nominal, setNominal] = useState<number | null>(null)
  last = { kind, pct, nominal }
  return (
    <DiscountField
      label="Diskon"
      kind={kind}
      pct={pct}
      nominal={nominal}
      amountText={kind === 'NONE' ? null : 'Rp1.764'}
      onKindChange={setKind}
      onPctChange={setPct}
      onNominalChange={setNominal}
    />
  )
}

describe('DiscountField (DESIGN CMP-07)', () => {
  it('treats an empty input as no discount and clears the value when switching unit', async () => {
    await changeLocale('id-ID')
    render(<Harness />)

    fireEvent.change(screen.getByLabelText('Diskon %'), { target: { value: '2' } })
    expect(last).toEqual({ kind: 'PERCENT', pct: '2', nominal: null })
    expect(screen.getByText('Rp1.764')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Diskon %'), { target: { value: '' } })
    expect(last.kind).toBe('NONE')

    fireEvent.change(screen.getByLabelText('Diskon %'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('radio', { name: 'Rp' }))
    expect(last).toEqual({ kind: 'NONE', pct: '', nominal: null })

    const rp = screen.getByLabelText('Diskon Rp')
    fireEvent.focus(rp)
    fireEvent.change(rp, { target: { value: '5000' } })
    expect(last).toEqual({ kind: 'NOMINAL', pct: '', nominal: 5000 })
  })
})
