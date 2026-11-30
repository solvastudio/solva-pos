import { describe, expect, it } from 'vitest'
import { AUDIT_ACTIONS, isAuditAction } from './actions'

describe('audit/domain actions', () => {
  it('validates legacy, auth, and generic actions', () => {
    expect(isAuditAction('sku_uom.updated')).toBe(true)
    expect(isAuditAction('auth.logout')).toBe(true)
    expect(isAuditAction('sale.void')).toBe(true)
    expect(isAuditAction('x.y')).toBe(false)
  })

  it('matches DB check constraint and contains no duplicates', () => {
    const pattern = /^[a-z_.]{3,60}$/
    for (const action of AUDIT_ACTIONS) {
      expect(action).toMatch(pattern)
    }
    expect(new Set(AUDIT_ACTIONS).size).toBe(AUDIT_ACTIONS.length)
  })
})
