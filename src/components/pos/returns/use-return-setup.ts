import { useEffect, useState } from 'react'
import type { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import { businessDate, type IsoInstant, type OutletTimezone } from '~/lib/kernel'
import { getOutlet, listActivePaymentMethods } from '~/pos/data/master.repo'
import type { PaymentMethodRecord } from '~/pos/db/types'
import { reportLoadFailure } from '~/pos/state/load-failure'

/** Master data the return screen needs: payment methods and today's business date at the outlet. */
export function useReturnSetup(shell: ReturnType<typeof usePosShellActions>) {
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodRecord[]>([])
  const [outletTimezone, setOutletTimezone] = useState<OutletTimezone>('Asia/Jakarta')
  const [outletCutoff, setOutletCutoff] = useState<string>('00:00')
  const [outletReady, setOutletReady] = useState(false)

  useEffect(() => {
    if (!shell.db || !shell.device) return
    let cancelled = false
    void Promise.all([
      listActivePaymentMethods(shell.db),
      getOutlet(shell.db, shell.device.outlet_id),
    ])
      .then(([methods, outlet]) => {
        if (cancelled) return
        setPaymentMethods(methods)
        if (outlet?.timezone) {
          setOutletTimezone(outlet.timezone as OutletTimezone)
        }
        if (outlet?.day_cutoff_time) {
          setOutletCutoff(outlet.day_cutoff_time.slice(0, 5))
        }
        setOutletReady(true)
      })
      .catch((err: unknown) => {
        if (!cancelled) reportLoadFailure(err)
      })
    return () => {
      cancelled = true
    }
  }, [shell.db, shell.device])

  const todayBusinessDate =
    shell.openShift?.business_date ??
    businessDate(
      new Date(shell.clockBounds.trustedNowMs).toISOString() as IsoInstant,
      outletTimezone,
      outletCutoff,
    )

  return { paymentMethods, outletReady, todayBusinessDate }
}
