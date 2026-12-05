import { describe, expect, it } from 'vitest'
import { isReservedOutletName, outletNameKey } from './outlet-name'

describe('outlet name rules', () => {
  it('normalizes case and surrounding spaces', () => {
    expect(outletNameKey('  Kuta Beach ')).toBe('kuta beach')
  })

  it('rejects fixed CSV column names regardless of case', () => {
    expect(isReservedOutletName('SKU_CODE')).toBe(true)
    expect(isReservedOutletName(' default_price ')).toBe(true)
    expect(isReservedOutletName('Error_Message')).toBe(true)
    expect(isReservedOutletName('Product Name')).toBe(true)
    expect(isReservedOutletName('default-price')).toBe(true)
    expect(isReservedOutletName('Kuta - Bali')).toBe(false)
    expect(isReservedOutletName('Kuta')).toBe(false)
  })
})
