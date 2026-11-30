import { describe, expect, it } from 'vitest'
import { AUDIT_ACTIONS } from './actions'
import { HIGH_RISK_ACTIONS, auditRisk } from './risk'

describe('audit/domain risk', () => {
  it('flags high-risk actions and leaves others normal', () => {
    expect(auditRisk('sale.void')).toBe('HIGH')
    expect(auditRisk('product.deleted')).toBe('HIGH')
    expect(auditRisk('product.updated')).toBe('NORMAL')
  })

  it('ensures every high-risk action belongs to AUDIT_ACTIONS', () => {
    const allowed = new Set<string>(AUDIT_ACTIONS)
    for (const action of HIGH_RISK_ACTIONS) {
      expect(allowed.has(action), action).toBe(true)
    }
  })
})
