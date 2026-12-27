import type { ShiftRecord } from '../db/types'

type OwnedShift = Pick<ShiftRecord, 'opened_by'>

/** True when another member's shift is open on this register (BR-SHF-011). */
export function isOthersShift(shift: OwnedShift | null, staffId: string | null | undefined): boolean {
  return shift !== null && shift.opened_by !== staffId
}

/** Manual cash drawer: another member's open drawer also needs the supervisor permission (BR-SHF-011). */
export function canOpenDrawer(input: {
  permissions: ReadonlySet<string>
  shift: OwnedShift | null
  staffId: string
}): boolean {
  if (!input.permissions.has('drawer.open')) return false
  return !isOthersShift(input.shift, input.staffId) || input.permissions.has('screen.unlock_override')
}
