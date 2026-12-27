import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { useToast } from '~/components/ui/Toast'
import { useLang } from '~/hooks/use-lang'
import { formatMoney, toMoney } from '~/lib/kernel'
import { listClosedShiftsForRegister } from '~/pos/data/shift.repo'
import type { ShiftRecord } from '~/pos/db/types'
import { kickActivePrintQueue } from '~/pos/printing/runtime'
import { can } from '~/pos/session/permissions'
import { reportLoadFailure } from '~/pos/state/load-failure'
import { printShiftRecap } from '~/pos/usecases/print/print-shift-recap'

export function PreviousShifts({ shell }: { shell: ReturnType<typeof usePosShellActions> }) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const { show: showToast } = useToast()
  const [shifts, setShifts] = useState<ShiftRecord[]>([])

  const staffId = shell.sessionStaff?.staffId
  const seesAll = can('viewShiftVariance')
  const registerId = shell.device?.register_id ?? null

  useEffect(() => {
    if (!shell.db || !registerId) {
      setShifts([])
      return
    }
    let cancelled = false
    void listClosedShiftsForRegister(shell.db, registerId)
      .then((rows) => {
        if (cancelled) return
        setShifts(seesAll ? rows : rows.filter((s) => s.opened_by === staffId))
      })
      .catch((err: unknown) => {
        if (!cancelled) reportLoadFailure(err)
      })
    return () => {
      cancelled = true
    }
  }, [registerId, seesAll, shell.db, staffId])

  if (shifts.length === 0) return null

  async function handleReprint(shiftId: string) {
    if (!shell.db) return
    try {
      await printShiftRecap(shell.db, shiftId)
    } catch {
      showToast({ tone: 'danger', message: t('pos.closeShift.printRecapFailed') })
      return
    }
    void kickActivePrintQueue()
    showToast({ tone: 'info', message: t('pos.closeShift.printRecapQueued') })
  }

  return (
    <Card className="flex flex-col gap-3 p-4">
      <h2 className="text-h3 font-semibold text-ink">{t('pos.shift.previous.title')}</h2>
      <div className="flex flex-col divide-y divide-line">
        {shifts.map((s) => (
          <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-body-sm">
            <div className="flex flex-col">
              <span className="font-medium text-ink">
                {new Date(s.occurred_at).toLocaleString(locale, {
                  timeZone: s.outlet_timezone || shell.outlet?.timezone,
                })}
              </span>
              <span className="text-ink-soft">{shell.staffMap.get(s.opened_by) ?? ''}</span>
            </div>
            <div className="flex items-center gap-3">
              <span className="font-mono text-ink">
                {formatMoney(toMoney(s.counted_cash ?? 0), locale)}
              </span>
              <Button type="button" variant="secondary" size="sm" onClick={() => void handleReprint(s.id)}>
                {t('pos.shift.previous.reprint')}
              </Button>
            </div>
          </div>
        ))}
      </div>
    </Card>
  )
}
