// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeLocale } from '~/i18n'
import type { OutletTaxSettingsView } from '~/modules/identity/shared'
import { TaxSettingsSection } from './TaxSettingsSection'

vi.mock('~/hooks/use-lang', () => ({ useLang: () => ({ locale: 'en-US' }) }))

const tax: OutletTaxSettingsView = {
  outletId: 'o1',
  taxProfile: 'PB1',
  priceTaxMode: 'EXCLUSIVE',
  cashRoundingUnit: 0,
  serviceChargeEnabled: false,
  serviceChargeRate: '0',
  serviceChargeTaxable: false,
  legalEntityIsPkp: false,
  timezone: 'Asia/Jakarta',
  dayCutoffTime: '00:00',
} as OutletTaxSettingsView

beforeEach(async () => {
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

describe('TaxSettingsSection', () => {
  it('asks for confirmation before saving a changed setting', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async () => {})
    render(<TaxSettingsSection tax={tax} taxRates={[]} onSaveTaxSettings={onSave} onAddTaxRate={vi.fn()} />)

    await user.click(screen.getAllByRole('switch')[0]!)
    await user.click(screen.getByRole('button', { name: /save/i }))
    expect(onSave).not.toHaveBeenCalled()

    const dialog = screen.getByRole('dialog')
    await user.click(dialog.querySelectorAll('button')[dialog.querySelectorAll('button').length - 1]!)
    expect(onSave).toHaveBeenCalledTimes(1)
  })

  it('adds a rate for this outlet', async () => {
    const user = userEvent.setup()
    const onAdd = vi.fn(async () => {})
    render(<TaxSettingsSection tax={tax} taxRates={[]} onSaveTaxSettings={vi.fn()} onAddTaxRate={onAdd} />)

    await user.click(screen.getByRole('button', { name: /rate/i }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ outletId: 'o1', taxCode: 'PPN' }))
  })
})
