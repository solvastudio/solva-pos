import { useEffect, useState } from 'react'
import { leaveAfterConfirm } from '~/components/pos/LeaveGuard'
import { useTenantNavigate } from '~/hooks/use-tenant-navigate'
import type { BootResult } from '~/pos/boot/boot'
import type { OutletRecord } from '~/pos/db/types'
import { getOutlet, listActiveStaff, listRegisters } from '~/pos/data/master.repo'
import { getMeta, setMeta } from '~/pos/data/meta.repo'
import { useShift } from '~/pos/hooks/use-shift'
import { clearSession, getSessionState } from '~/pos/session/session'
import { kickActiveSync } from '~/pos/sync'
import { reportLoadFailure } from '~/pos/state/load-failure'

export interface ClockBounds {
  trustedNowMs: number
  maxSeenMs: number
}

export function formatPosOutletLabel(
  outlet: { name: string; code: string },
  register: { name: string; code: string },
): string {
  return `${outlet.name || outlet.code} · ${register.name || register.code}`
}

export function usePosShellActions(tenant: string, bootResult: BootResult) {
  const navigate = useTenantNavigate()
  const cleanSlug = tenant.toLowerCase()
  const sessionStaff = getSessionState().staff

  const db = bootResult.kind === 'READY' ? bootResult.db : null
  const device = bootResult.kind === 'READY' ? bootResult.device : null
  const tenantName =
    bootResult.kind === 'READY' && bootResult.tenant?.name ? bootResult.tenant.name : tenant

  const { openShift, loading: shiftLoading } = useShift(db, device?.register_id ?? null)

  const [staffName, setStaffName] = useState('')
  const [staffMap, setStaffMap] = useState<ReadonlyMap<string, string>>(new Map())
  const [outletLabel, setOutletLabel] = useState<string | undefined>(undefined)
  const [outlet, setOutlet] = useState<OutletRecord | null>(null)
  const [clockBounds, setClockBounds] = useState<ClockBounds>(() => ({
    trustedNowMs: Date.now(),
    maxSeenMs: Date.now(),
  }))

  useEffect(() => {
    if (!db || !device || !sessionStaff) return
    let cancelled = false
    void Promise.all([
      getOutlet(db, device.outlet_id),
      listRegisters(db, device.outlet_id),
      listActiveStaff(db),
      getMeta(db, 'clock'),
    ]).then(([loadedOutlet, regs, staff, clockMeta]) => {
      if (cancelled) return
      const map = new Map<string, string>()
      for (const s of staff) {
        map.set(s.id, s.display_name)
      }
      setStaffMap(map)
      setStaffName(map.get(sessionStaff.staffId) ?? '')
      setOutlet(loadedOutlet ?? null)
      const reg = regs.find((r) => r.id === device.register_id)
      if (loadedOutlet && reg) {
        setOutletLabel(formatPosOutletLabel(loadedOutlet, reg))
      }
      const now = Date.now()
      const trustedNowMs = now + (clockMeta?.offset_ms ?? 0)
      const parsedMax = clockMeta?.max_seen_time ? Date.parse(clockMeta.max_seen_time) : Number.NaN
      const maxSeenMs = Number.isFinite(parsedMax) ? Math.max(parsedMax, trustedNowMs) : trustedNowMs
      setClockBounds({ trustedNowMs, maxSeenMs })
    })
      .catch((err: unknown) => {
        if (!cancelled) reportLoadFailure(err)
      })
    return () => {
      cancelled = true
    }
  }, [db, device, sessionStaff])

  function handleLocaleChange(next: 'id-ID' | 'en-US') {
    if (db) void setMeta(db, 'locale', next)
  }

  async function handleLockScreen() {
    if (db && sessionStaff) {
      // Locking must never fail on a clock read: fall back to the device clock.
      const clock = await getMeta(db, 'clock').catch(() => undefined)
      await setMeta(db, 'idle_lock', {
        locked: true,
        locked_staff_id: sessionStaff.staffId,
        locked_at: new Date(Date.now() + (clock?.offset_ms ?? 0)).toISOString(),
      })
    }
    clearSession()
    void navigate({ to: '/$tenant/pos/login', replace: true })
  }

  function handleSwitchStaff() {
    leaveAfterConfirm(() => {
      clearSession()
      void navigate({ to: '/$tenant/pos/login', replace: true })
    })
  }

  function handleSyncNow() {
    void kickActiveSync()
  }

  return {
    db,
    device,
    tenantName,
    cleanSlug,
    sessionStaff,
    staffName: staffName || sessionStaff?.staffId || '',
    staffMap,
    outlet,
    outletLabel,
    openShift,
    shiftLoading,
    clockBounds,
    handleLocaleChange,
    handleLockScreen,
    handleSwitchStaff,
    handleSyncNow,
    navigate,
  }
}
