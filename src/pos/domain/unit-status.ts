import type { ShiftRecord } from '../db/types'

type ShiftFlag = Pick<ShiftRecord, 'restricted'> | null

/** Restriction lifts by itself once the unit is active again (BR-SHF-019). */
export function isShiftRestricted(shift: ShiftFlag, unitInactive: boolean): boolean {
  return unitInactive && Boolean(shift?.restricted)
}

/** On an inactive unit only a shift that was already running may still open new bills (BR-SHF-019). */
export function canOpenNewBill(shift: ShiftFlag, unitInactive: boolean): boolean {
  return !unitInactive || (shift !== null && !shift.restricted)
}
