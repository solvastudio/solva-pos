import { describe, expect, it } from 'vitest'
import { isReceiptDraftDirty, isTaxDraftDirty, type TaxDraft } from './settings-dirty'

const SAVED = {
  taxProfile: 'PPN',
  priceTaxMode: 'INCLUSIVE',
  cashRoundingUnit: 100,
  serviceChargeEnabled: false,
  serviceChargeRate: '5.0000',
  serviceChargeTaxable: false,
} as never

const SAME: TaxDraft = {
  taxProfile: 'PPN',
  priceTaxMode: 'INCLUSIVE',
  cashRoundingUnit: 100,
  serviceChargeEnabled: false,
  serviceChargeRate: '5.0000',
  serviceChargeTaxable: false,
}

describe('isTaxDraftDirty', () => {
  it('is clean when the draft equals the saved settings', () => {
    expect(isTaxDraftDirty(SAVED, SAME)).toBe(false)
  })

  it('ignores spaces around the service charge rate', () => {
    expect(isTaxDraftDirty(SAVED, { ...SAME, serviceChargeRate: ' 5.0000 ' })).toBe(false)
  })

  it('is dirty when any field changes', () => {
    expect(isTaxDraftDirty(SAVED, { ...SAME, taxProfile: 'PB1' })).toBe(true)
    expect(isTaxDraftDirty(SAVED, { ...SAME, serviceChargeEnabled: true })).toBe(true)
    expect(isTaxDraftDirty(SAVED, { ...SAME, serviceChargeRate: '10' })).toBe(true)
  })
})

describe('isReceiptDraftDirty', () => {
  it('treats a missing record as empty defaults', () => {
    expect(isReceiptDraftDirty(null, { receiptLocale: 'id-ID', headerText: '', footerText: '' })).toBe(false)
    expect(isReceiptDraftDirty(null, { receiptLocale: 'id-ID', headerText: 'Halo', footerText: '' })).toBe(true)
  })

  it('compares each field with the saved record', () => {
    const saved = { receiptLocale: 'en-US', headerText: 'A', footerText: 'B' } as const
    expect(isReceiptDraftDirty(saved, { receiptLocale: 'en-US', headerText: 'A', footerText: 'B' })).toBe(false)
    expect(isReceiptDraftDirty(saved, { receiptLocale: 'id-ID', headerText: 'A', footerText: 'B' })).toBe(true)
    expect(isReceiptDraftDirty(saved, { receiptLocale: 'en-US', headerText: 'A', footerText: '' })).toBe(true)
  })
})
