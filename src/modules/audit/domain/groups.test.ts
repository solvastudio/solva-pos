import { describe, expect, it } from 'vitest'
import { AUDIT_ACTIONS } from './actions'
import { actionGroup } from './groups'

describe('audit/domain groups', () => {
  it('maps legacy, generic, and auth actions to groups', () => {
    expect(actionGroup('sale.void')).toBe('SALES')
    expect(actionGroup('product.updated')).toBe('CATALOG')
    expect(actionGroup('supplier.deleted')).toBe('INVENTORY')
    expect(actionGroup('auth.logout')).toBe('SECURITY')
    expect(actionGroup('nonsense')).toBeNull()
  })

  it('assigns a non-null group to every action in AUDIT_ACTIONS', () => {
    for (const action of AUDIT_ACTIONS) {
      expect(actionGroup(action), action).not.toBeNull()
    }
  })
})
