import { describe, expect, it } from 'vitest'
import { resolveTab } from '~/lib/admin-nav/tabs'
import { buildProductTabRules, visibleProductTabs } from './product-tabs'

const MENU = { product: { productType: 'MENU_FNB' }, modifierGroupLinkCount: 0, recipeItemCount: 0 }
const RETAIL = { product: { productType: 'RETAIL' }, modifierGroupLinkCount: 0, recipeItemCount: 0 }

function visible(input: Parameters<typeof buildProductTabRules>[0]): string[] {
  return [...visibleProductTabs(buildProductTabRules(input))]
}

describe('buildProductTabRules', () => {
  it('shows every tab for a menu product when the member may do everything', () => {
    expect(visible({ canEditMaster: true, historyEnabled: true, detail: MENU })).toEqual([
      'info', 'variants', 'uoms', 'prices', 'availability', 'modifiers', 'recipe', 'history',
    ])
  })

  it('hides modifiers and recipe for a retail product without stored rows', () => {
    expect(visible({ canEditMaster: true, historyEnabled: false, detail: RETAIL })).toEqual([
      'info', 'variants', 'uoms', 'prices', 'availability',
    ])
  })

  it('shows dormant modifiers and recipe for a retail product that still stores rows', () => {
    const detail = { ...RETAIL, modifierGroupLinkCount: 2, recipeItemCount: 1 }
    expect(visible({ canEditMaster: true, historyEnabled: false, detail })).toContain('modifiers')
    expect(visible({ canEditMaster: true, historyEnabled: false, detail })).toContain('recipe')
  })

  it('shows only info, variants and uoms to a member without catalog.manage', () => {
    expect(visible({ canEditMaster: false, historyEnabled: false, detail: MENU })).toEqual([
      'info', 'variants', 'uoms',
    ])
  })

  it('history needs its own permission', () => {
    expect(visible({ canEditMaster: false, historyEnabled: true, detail: MENU })).toContain('history')
  })
})

describe('tab resolution for a product', () => {
  it('a permission-only rule set (no detail) never reports an inapplicable tab', () => {
    const rules = buildProductTabRules({ canEditMaster: true, historyEnabled: false })
    expect(resolveTab(rules, 'recipe')).toEqual({ kind: 'show', tab: 'recipe' })
  })

  it('forbids a tab the member may not open', () => {
    const rules = buildProductTabRules({ canEditMaster: false, historyEnabled: false, detail: MENU })
    expect(resolveTab(rules, 'prices')).toEqual({ kind: 'forbidden' })
  })

  it('falls back to info for a tab that does not apply to the product', () => {
    const rules = buildProductTabRules({ canEditMaster: true, historyEnabled: false, detail: RETAIL })
    expect(resolveTab(rules, 'recipe')).toEqual({ kind: 'fallback', tab: 'info' })
  })
})
