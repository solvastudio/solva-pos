import { describe, expect, it } from 'vitest'
import { planBarcodeReplace, type ExistingBarcodeForPlan } from './barcode-replace-plan'

const row = (id: string, barcode: string, isPrimary: boolean, sortOrder: number): ExistingBarcodeForPlan => ({
  id,
  barcode,
  barcodeKey: barcode.padStart(14, '0'),
  isPrimary,
  sortOrder,
})

describe('planBarcodeReplace (BR-CAT-035)', () => {
  it('adds all barcodes for an empty list, first one primary', () => {
    const p = planBarcodeReplace([], ['8991001000002', '8991001000026'])
    expect(p.toAdd).toEqual([
      { barcode: '8991001000002', barcodeKey: '08991001000002', isPrimary: true, sortOrder: 0 },
      { barcode: '8991001000026', barcodeKey: '08991001000026', isPrimary: false, sortOrder: 1 },
    ])
    expect(p.toRemove).toEqual([])
    expect(p.primaryOn).toBeNull()
    expect(p.primaryOff).toEqual([])
    expect(p.unchanged).toBe(0)
  })

  it('replaces A|C with A|B: removes C, adds B, keeps A primary', () => {
    const existing = [row('a', '8991001000002', true, 0), row('c', '8991001000019', false, 1)]
    const p = planBarcodeReplace(existing, ['8991001000002', '8991001000026'])
    expect(p.toRemove.map((r) => r.id)).toEqual(['c'])
    expect(p.toAdd.map((r) => r.barcode)).toEqual(['8991001000026'])
    expect(p.toAdd[0]!.isPrimary).toBe(false)
    expect(p.toAdd[0]!.sortOrder).toBe(2)
    expect(p.primaryOn).toBeNull()
    expect(p.primaryOff).toEqual([])
    expect(p.unchanged).toBe(1)
  })

  it('moves the primary flag when the order changes', () => {
    const existing = [row('a', '8991001000002', true, 0), row('b', '8991001000026', false, 1)]
    const p = planBarcodeReplace(existing, ['8991001000026', '8991001000002'])
    expect(p.primaryOn).toBe('b')
    expect(p.primaryOff).toEqual(['a'])
    expect(p.toAdd).toEqual([])
    expect(p.toRemove).toEqual([])
    expect(p.unchanged).toBe(0)
  })

  it('matches by GTIN key and keeps the stored spelling (UPC-A vs EAN-13)', () => {
    const existing = [
      { id: 'u', barcode: '036000291452', barcodeKey: '00036000291452', isPrimary: true, sortOrder: 0 },
    ]
    const p = planBarcodeReplace(existing, ['0036000291452'])
    expect(p.toAdd).toEqual([])
    expect(p.toRemove).toEqual([])
    expect(p.unchanged).toBe(1)
  })

  it('treats a barcode that differs only by letter case as the same and keeps the stored spelling', () => {
    const existing = [{ id: 'k', barcode: 'AB-1', barcodeKey: 'ab-1', isPrimary: true, sortOrder: 0 }]
    const p = planBarcodeReplace(existing, ['ab-1'])
    expect(p.toAdd).toEqual([])
    expect(p.toRemove).toEqual([])
    expect(p.primaryOn).toBeNull()
    expect(p.primaryOff).toEqual([])
    expect(p.unchanged).toBe(1)
  })

  it('a new first barcode becomes primary and the old primary is unset', () => {
    const existing = [row('a', '8991001000002', true, 0)]
    const p = planBarcodeReplace(existing, ['8991001000019', '8991001000002'])
    expect(p.toAdd).toEqual([
      { barcode: '8991001000019', barcodeKey: '08991001000019', isPrimary: true, sortOrder: 1 },
    ])
    expect(p.primaryOff).toEqual(['a'])
    expect(p.primaryOn).toBeNull()
  })
})
