import { describe, expect, it } from 'vitest'
import { canOpenNewBill, isShiftRestricted } from './unit-status'

describe('unit-status rules (BR-SHF-019)', () => {
  it.each([
    { shift: null, unitInactive: false, restricted: false, canOpen: true },
    { shift: null, unitInactive: true, restricted: false, canOpen: false },
    { shift: {}, unitInactive: true, restricted: false, canOpen: true },
    { shift: { restricted: true }, unitInactive: true, restricted: true, canOpen: false },
    { shift: { restricted: true }, unitInactive: false, restricted: false, canOpen: true },
  ])('shift=$shift unitInactive=$unitInactive', ({ shift, unitInactive, restricted, canOpen }) => {
    expect(isShiftRestricted(shift, unitInactive)).toBe(restricted)
    expect(canOpenNewBill(shift, unitInactive)).toBe(canOpen)
  })
})
