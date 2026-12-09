import type { OutletTaxSettingsView } from '~/modules/identity/shared'

export interface TaxDraft {
  taxProfile: OutletTaxSettingsView['taxProfile']
  priceTaxMode: OutletTaxSettingsView['priceTaxMode']
  cashRoundingUnit: OutletTaxSettingsView['cashRoundingUnit']
  serviceChargeEnabled: boolean
  serviceChargeRate: string
  serviceChargeTaxable: boolean
}

/** True when the tax form holds values that differ from the saved outlet tax settings. */
export function isTaxDraftDirty(saved: OutletTaxSettingsView, draft: TaxDraft): boolean {
  return (
    draft.taxProfile !== saved.taxProfile ||
    draft.priceTaxMode !== saved.priceTaxMode ||
    draft.cashRoundingUnit !== saved.cashRoundingUnit ||
    draft.serviceChargeEnabled !== saved.serviceChargeEnabled ||
    draft.serviceChargeRate.trim() !== saved.serviceChargeRate ||
    draft.serviceChargeTaxable !== saved.serviceChargeTaxable
  )
}

export interface ReceiptDraft {
  receiptLocale: 'id-ID' | 'en-US'
  headerText: string
  footerText: string
}

export interface SavedReceipt {
  receiptLocale?: 'id-ID' | 'en-US' | null
  headerText?: string | null
  footerText?: string | null
}

/** True when the receipt form differs from the saved receipt settings (a missing record counts as empty defaults). */
export function isReceiptDraftDirty(saved: SavedReceipt | null | undefined, draft: ReceiptDraft): boolean {
  return (
    draft.receiptLocale !== (saved?.receiptLocale ?? 'id-ID') ||
    draft.headerText !== (saved?.headerText ?? '') ||
    draft.footerText !== (saved?.footerText ?? '')
  )
}
