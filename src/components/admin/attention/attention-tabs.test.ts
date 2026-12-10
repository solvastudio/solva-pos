import { describe, expect, it } from 'vitest'
import { defaultTab, resolveTab, tabSearchValue } from '~/lib/admin-nav/tabs'
import { buildAttentionTabRules } from './attention-tabs'

describe('attention tabs', () => {
  it('defaults to attention for a member who manages users', () => {
    const rules = buildAttentionTabRules(['user.manage', 'gap.annotate'])
    expect(defaultTab(rules)).toBe('attention')
    expect(tabSearchValue(rules, 'attention')).toBeUndefined()
    expect(tabSearchValue(rules, 'gaps')).toBe('gaps')
  })

  it('defaults to gaps for a member who only annotates gaps', () => {
    const rules = buildAttentionTabRules(['gap.annotate'])
    expect(defaultTab(rules)).toBe('gaps')
    expect(tabSearchValue(rules, 'gaps')).toBeUndefined()
  })

  it('forbids a tab the member may not open', () => {
    expect(resolveTab(buildAttentionTabRules(['gap.annotate']), 'attention')).toEqual({
      kind: 'forbidden',
    })
    expect(resolveTab(buildAttentionTabRules(['user.manage']), 'gaps')).toEqual({
      kind: 'forbidden',
    })
  })

  it('has no tab at all without either permission', () => {
    expect(defaultTab(buildAttentionTabRules([]))).toBeNull()
    expect(resolveTab(buildAttentionTabRules([]), undefined)).toEqual({ kind: 'forbidden' })
  })

  it('opens the cost price tab for a member who may adjust costs', () => {
    const rules = buildAttentionTabRules(['inventory.cost_adjust'])
    expect(defaultTab(rules)).toBe('costs')
    expect(resolveTab(rules, 'gaps')).toEqual({ kind: 'forbidden' })
  })
})
