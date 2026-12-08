import { useEffect, useRef, useState } from 'react'
import type { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import { businessDate, type OutletTimezone } from '~/lib/kernel'
import { getOutlet, getRoleForUserAtOutlet } from '~/pos/data/master.repo'
import { getMeta } from '~/pos/data/meta.repo'
import { buildConfigSnapshot } from '~/pos/domain/config-snapshot'
import { posCartStore } from '~/pos/state/cart-store'

type PosShell = ReturnType<typeof usePosShellActions>

export interface SellSessionInput {
  readonly db: PosShell['db']
  readonly device: PosShell['device']
  readonly sessionStaff: PosShell['sessionStaff']
  readonly openShiftId: string | null
  readonly onLoadFailed: () => void
}

/**
 * Loads the cashier's discount limit and the outlet config snapshot for today's business date, then hydrates the cart.
 * `configBlocked` is true when no valid config snapshot exists (selling is blocked).
 */
export function useSellSession({ db, device, sessionStaff, openShiftId, onLoadFailed }: SellSessionInput) {
  const [roleLimitPct, setRoleLimitPct] = useState('0')
  const [configBlocked, setConfigBlocked] = useState(false)
  // Read inside the load effect without making a shift change or a new callback reload everything.
  const openShiftIdRef = useRef(openShiftId)
  openShiftIdRef.current = openShiftId
  const onLoadFailedRef = useRef(onLoadFailed)
  onLoadFailedRef.current = onLoadFailed

  useEffect(() => {
    if (!db || !device || !sessionStaff) return
    let cancelled = false

    void Promise.all([
      getOutlet(db, device.outlet_id),
      getRoleForUserAtOutlet(db, sessionStaff.staffId, device.outlet_id),
      getMeta(db, 'clock'),
    ])
      .then(async ([outlet, role, clock]) => {
        if (cancelled) return
        if (role?.discount_limit_pct !== undefined) setRoleLimitPct(String(role.discount_limit_pct))

        const trustedNow = new Date(Date.now() + (clock?.offset_ms ?? 0)).toISOString()
        const bDate = outlet
          ? businessDate(trustedNow, outlet.timezone as OutletTimezone, outlet.day_cutoff_time)
          : trustedNow.slice(0, 10)

        const cfgRes = await buildConfigSnapshot(db, { outletId: device.outlet_id, businessDate: bDate })
        if (cancelled) return
        if (!cfgRes.ok) {
          setConfigBlocked(true)
          return
        }
        setConfigBlocked(false)
        await posCartStore.getState().hydrate(db, {
          registerId: device.register_id,
          staffId: sessionStaff.staffId,
          shiftId: openShiftIdRef.current,
          config: cfgRes.config,
          cashRoundingUnit: cfgRes.cashRoundingUnit,
          taxRateId: cfgRes.taxRateId,
        })
      })
      .catch(() => {
        if (!cancelled) onLoadFailedRef.current()
      })

    return () => {
      cancelled = true
    }
  }, [db, device, sessionStaff])

  useEffect(() => {
    posCartStore.getState().updateConfig({ shiftId: openShiftId })
  }, [openShiftId])

  return { roleLimitPct, configBlocked }
}
