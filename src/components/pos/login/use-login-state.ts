import { useCallback, useEffect, useState } from 'react'
import { formatPosOutletLabel } from '~/components/pos/shell/use-pos-shell-actions'
import type { BootResult } from '~/pos/boot/boot'
import { getOutlet, getStaffById, listRegisters } from '~/pos/data/master.repo'
import { getMeta } from '~/pos/data/meta.repo'
import {
  listPosStaffWithPins,
  listStaffPinRecordsByUserIds,
  listStaffPinStatesForDevice,
  type PosStaffSummary,
} from '~/pos/data/pin.repo'
import { getOpenShiftForRegister } from '~/pos/data/shift.repo'
import type { StaffPinStateRecord } from '~/pos/db/types'
import { useSyncState } from '~/pos/hooks/use-sync-state'
import type { ClockMeta } from '~/pos/session/login-view'

interface LoginData {
  staff: PosStaffSummary[]
  lockStates: Map<string, StaffPinStateRecord>
  epochByUser: Map<string, number>
  clockMeta: ClockMeta | null
  registerLabel: string | undefined
  idleLockStaffId: string | null
  openShiftOwner: { userId: string; name: string } | null
  /** False until the first read from the device finished. */
  loaded: boolean
}

const EMPTY: LoginData = {
  staff: [],
  lockStates: new Map(),
  epochByUser: new Map(),
  clockMeta: null,
  registerLabel: undefined,
  idleLockStaffId: null,
  openShiftOwner: null,
  loaded: false,
}

/** Everything the sign-in screen reads from the device; reloaded after each successful sync. */
export function useLoginState(bootResult: BootResult) {
  const [data, setData] = useState<LoginData>(EMPTY)
  const { syncState } = useSyncState()

  const reload = useCallback(async () => {
    if (bootResult.kind !== 'READY') return
    const { db, device } = bootResult

    const [staff, lockStates, idleMeta, clock, outlet, regs] = await Promise.all([
      listPosStaffWithPins(db, device.outlet_id),
      listStaffPinStatesForDevice(db, device.device_id),
      getMeta(db, 'idle_lock'),
      getMeta(db, 'clock'),
      getOutlet(db, device.outlet_id),
      listRegisters(db, device.outlet_id),
    ])

    const pinRecords = await listStaffPinRecordsByUserIds(
      db,
      staff.map((s) => s.userId),
    )
    const epochByUser = new Map<string, number>()
    for (const s of staff) {
      const rec = pinRecords.get(s.userId)
      if (rec) epochByUser.set(s.userId, rec.pin_epoch)
    }

    const reg = regs.find((r) => r.id === device.register_id)
    // Read from app_user, not the PIN list: the owner may have no PIN anymore.
    const openShift = await getOpenShiftForRegister(db, device.register_id)
    const owner = openShift ? await getStaffById(db, openShift.opened_by) : null
    setData((prev) => ({
      staff,
      lockStates,
      epochByUser,
      clockMeta: clock ? { offset_ms: clock.offset_ms, max_seen_time: clock.max_seen_time } : null,
      registerLabel: outlet && reg ? formatPosOutletLabel(outlet, reg) : prev.registerLabel,
      idleLockStaffId: (idleMeta?.locked && idleMeta.locked_staff_id) || null,
      openShiftOwner: owner ? { userId: owner.id, name: owner.display_name } : null,
      loaded: true,
    }))
  }, [bootResult])

  useEffect(() => {
    void reload()
  }, [reload, syncState.lastSuccessAt])

  const clearIdleLock = useCallback(() => setData((prev) => ({ ...prev, idleLockStaffId: null })), [])

  return { ...data, reload, clearIdleLock }
}
