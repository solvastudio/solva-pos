import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '~/components/ui/Button'
import { Dialog } from '~/components/ui/Dialog'
import { useLang } from '~/hooks/use-lang'
import { formatMoney, toMoney } from '~/lib/kernel'
import { getMeta } from '~/pos/data/meta.repo'
import { removeShiftClosedNotice } from '~/pos/data/shift-notice.repo'
import type { SolvaDb } from '~/pos/db/solva-db'
import { getCachedBootPos } from '~/pos/hooks/use-boot'
import { getSessionState } from '~/pos/session/session'

export function ShiftClosedNotice({ tenantSlug }: { tenantSlug: string }) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const [db, setDb] = useState<SolvaDb | null>(null)

  useEffect(() => {
    let cancelled = false
    void getCachedBootPos(tenantSlug).then((boot) => {
      if (!cancelled && boot.kind === 'READY') setDb(boot.db)
    })
    return () => {
      cancelled = true
    }
  }, [tenantSlug])

  const notices = useLiveQuery(
    async () => (db ? ((await getMeta(db, 'shift_closed_notice')) ?? []) : []),
    [db],
    [],
  )

  const staffId = getSessionState().staff?.staffId
  const notice = staffId ? notices.find((n) => n.user_id === staffId) ?? null : null
  if (!db || !notice) return null

  const closerName = notice.closed_by_name ?? t('pos.shift.closedNotice.unknownCloser')

  return (
    <Dialog
      open
      onOpenChange={() => void removeShiftClosedNotice(db, notice.shift_id)}
      title={t('pos.shift.closedNotice.title')}
      size="sm"
      footer={
        <Button variant="primary" size="md" onClick={() => void removeShiftClosedNotice(db, notice.shift_id)}>
          {t('pos.shift.closedNotice.ok')}
        </Button>
      }
    >
      <p className="text-body text-ink">
        {t('pos.shift.closedNotice.body', {
          name: closerName,
          counted: formatMoney(toMoney(notice.counted_cash), locale),
        })}
        {notice.variance !== null
          ? ` ${t('pos.shift.closedNotice.variance', {
              variance: formatMoney(toMoney(notice.variance), locale),
            })}`
          : ''}
      </p>
    </Dialog>
  )
}
