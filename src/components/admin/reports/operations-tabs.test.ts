import { describe, expect, it } from 'vitest'
import { defaultTab, resolveTab } from '~/lib/admin-nav/tabs'
import { buildOperationsTabRules } from './operations-tabs'

describe('operations tabs', () => {
  it('defaults to staleHarga', () => {
    expect(
      defaultTab(
        buildOperationsTabRules({
          fnbEnabled: true,
          fnbOnRetailCount: 0,
          inactiveShiftCount: 0,
        }),
      ),
    ).toBe('staleHarga')
  })

  it('shows an F&B bill tab only for tenants that use F&B', () => {
    const fnb = buildOperationsTabRules({
      fnbEnabled: true,
      fnbOnRetailCount: 0,
      inactiveShiftCount: 0,
    })
    const retail = buildOperationsTabRules({
      fnbEnabled: false,
      fnbOnRetailCount: 0,
      inactiveShiftCount: 0,
    })
    expect(resolveTab(fnb, 'orphanBills')).toEqual({ kind: 'show', tab: 'orphanBills' })
    expect(resolveTab(retail, 'orphanBills')).toEqual({ kind: 'fallback', tab: 'staleHarga' })
    expect(resolveTab(retail, 'duplicateBills')).toEqual({ kind: 'fallback', tab: 'staleHarga' })
  })

  it('decides fnbOnRetail only once the count is known', () => {
    const unknown = buildOperationsTabRules({
      fnbEnabled: true,
      fnbOnRetailCount: undefined,
      inactiveShiftCount: 0,
    })
    const none = buildOperationsTabRules({
      fnbEnabled: true,
      fnbOnRetailCount: 0,
      inactiveShiftCount: 0,
    })
    const some = buildOperationsTabRules({
      fnbEnabled: true,
      fnbOnRetailCount: 3,
      inactiveShiftCount: 0,
    })
    expect(resolveTab(unknown, 'fnbOnRetail')).toEqual({ kind: 'show', tab: 'fnbOnRetail' })
    expect(resolveTab(none, 'fnbOnRetail')).toEqual({ kind: 'fallback', tab: 'staleHarga' })
    expect(resolveTab(some, 'fnbOnRetail')).toEqual({ kind: 'show', tab: 'fnbOnRetail' })
  })

  it('hides inactiveShifts when the count is zero', () => {
    const none = buildOperationsTabRules({
      fnbEnabled: true,
      fnbOnRetailCount: 0,
      inactiveShiftCount: 0,
    })
    const some = buildOperationsTabRules({
      fnbEnabled: true,
      fnbOnRetailCount: 0,
      inactiveShiftCount: 1,
    })
    expect(resolveTab(none, 'inactiveShifts')).toEqual({ kind: 'fallback', tab: 'staleHarga' })
    expect(resolveTab(some, 'inactiveShifts')).toEqual({ kind: 'show', tab: 'inactiveShifts' })
  })

  it('never forbids a tab (the page permission covers all of them)', () => {
    const rules = buildOperationsTabRules({
      fnbEnabled: true,
      fnbOnRetailCount: 1,
      inactiveShiftCount: 1,
    })
    expect(resolveTab(rules, 'gapInvoice').kind).toBe('show')
  })
})
