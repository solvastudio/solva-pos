import { describe, expect, it } from 'vitest'
import { stockPermsOf } from './stock-perms'

describe('stockPermsOf', () => {
  it('maps permissions to flags and defaults the business type', () => {
    expect(stockPermsOf({ permissions: ['inventory.manage', 'inventory.view_cost'] })).toEqual({
      canManage: true,
      canManageSuppliers: false,
      canCostAdjust: false,
      canStockAdjust: false,
      canViewCost: true,
      businessType: 'BOTH',
    })
  })

  it('treats a missing session as no permissions', () => {
    expect(stockPermsOf(null).canManage).toBe(false)
    expect(stockPermsOf(undefined).businessType).toBe('BOTH')
  })

  it('keeps the tenant business type', () => {
    expect(stockPermsOf({ permissions: [], businessType: 'RETAIL' }).businessType).toBe('RETAIL')
  })
})
