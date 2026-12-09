import type { TabRule } from '~/lib/admin-nav/tabs'

export const SETTINGS_TAB_IDS = ['general', 'tax', 'receipt', 'payment-methods'] as const

export type SettingsTabId = (typeof SETTINGS_TAB_IDS)[number]

export const SETTINGS_TAB_TITLE_KEYS: Readonly<Record<SettingsTabId, string>> = {
  general: 'admin.settings.tabGeneral',
  tax: 'admin.settings.tabTax',
  receipt: 'admin.settings.tabReceipt',
  'payment-methods': 'admin.settings.tabPaymentMethods',
}

/** Every tab uses the page permission, so all four are always allowed and applicable. */
export const SETTINGS_TAB_RULES: readonly TabRule<SettingsTabId>[] = SETTINGS_TAB_IDS.map((id) => ({
  id,
}))
