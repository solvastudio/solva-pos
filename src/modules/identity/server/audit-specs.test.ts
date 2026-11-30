import { describe, expect, it } from 'vitest'
import {
  IDENTITY_AUDIT_SPECS,
  LEGAL_ENTITY_AUDIT_SPEC,
  OUTLET_AUDIT_SPEC,
  OUTLET_RECEIPT_SETTING_AUDIT_SPEC,
  PAYMENT_METHOD_AUDIT_SPEC,
} from './audit-specs'

describe('identity/server audit-specs', () => {
  it('whitelists every snapshot key, builds non-empty labels, and sets outlet root on receipt settings', () => {
    const leRow = {
      id: 'le1',
      name: 'PT Solva',
      npwp: '012345678901234',
      isPkp: true,
      pkpSince: '2026-01-01',
      address: 'Jl. Merdeka 1',
    }
    for (const key of Object.keys(LEGAL_ENTITY_AUDIT_SPEC.snapshot(leRow))) {
      expect(LEGAL_ENTITY_AUDIT_SPEC.fields).toContain(key)
    }
    expect(LEGAL_ENTITY_AUDIT_SPEC.label(leRow)).toBe('PT Solva')

    const outletRow = {
      id: 'o1',
      code: 'MAIN',
      name: 'Outlet Utama',
      isActive: true,
      timezone: 'Asia/Jakarta',
      dayCutoffTime: '00:00',
      priceTaxMode: 'INCLUSIVE',
      taxProfile: 'PB1',
      legalEntityName: 'PT Solva',
      address: 'Jl. Sudirman',
      phone: null,
    }
    const outletSnap = OUTLET_AUDIT_SPEC.snapshot(outletRow)
    for (const key of Object.keys(outletSnap)) {
      expect(OUTLET_AUDIT_SPEC.fields).toContain(key)
    }
    expect(outletSnap.legalEntity).toBe('PT Solva')
    expect(outletSnap.address).toBe('Jl. Sudirman')
    expect(outletSnap.contactNumber).toBeNull()
    expect(OUTLET_AUDIT_SPEC.label(outletRow)).toBe('Outlet Utama')

    const longText = 'x'.repeat(600)
    const receiptRow = {
      id: 'rs1',
      outletId: 'o1',
      outletName: 'Outlet Utama',
      headerText: longText,
      footerText: 'Terima kasih',
      receiptLocale: 'id-ID',
    }
    const receiptSnap = OUTLET_RECEIPT_SETTING_AUDIT_SPEC.snapshot(receiptRow)
    for (const key of Object.keys(receiptSnap)) {
      expect(OUTLET_RECEIPT_SETTING_AUDIT_SPEC.fields).toContain(key)
    }
    expect(receiptSnap.header).toHaveLength(500)
    expect(OUTLET_RECEIPT_SETTING_AUDIT_SPEC.label(receiptRow)).toBe('Outlet Utama')
    expect(OUTLET_RECEIPT_SETTING_AUDIT_SPEC.root?.(receiptRow)).toEqual({
      type: 'outlet',
      id: 'o1',
    })

    const pmRow = {
      id: 'pm1',
      code: 'QRIS',
      kind: 'NON_CASH',
      name: 'QRIS Statis',
      requiresReference: true,
      sortOrder: 2,
      isActive: true,
    }
    for (const key of Object.keys(PAYMENT_METHOD_AUDIT_SPEC.snapshot(pmRow))) {
      expect(PAYMENT_METHOD_AUDIT_SPEC.fields).toContain(key)
    }
    expect(PAYMENT_METHOD_AUDIT_SPEC.label(pmRow)).toBe('QRIS Statis')
    expect(PAYMENT_METHOD_AUDIT_SPEC.snapshot(pmRow)).toMatchObject({
      requiresReference: true,
      sortOrder: 2,
    })
    expect(IDENTITY_AUDIT_SPECS).toHaveLength(4)
  })
})
