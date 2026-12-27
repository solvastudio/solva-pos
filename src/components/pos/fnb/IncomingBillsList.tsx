import { useTranslation } from 'react-i18next'
import { Button } from '~/components/ui/Button'
import { EmptyState } from '~/components/ui/EmptyState'
import { Check, CircleAlert, Inbox } from '~/components/ui/icons'
import type { BillSnapshotRecord } from '~/pos/db/types'
import { estimateBillGross } from '~/pos/domain/bill-totals'
import { BillList, BillRow } from './BillRow'
import { formatTimeHhMm } from './TableCard'

export interface IncomingBillsListProps {
  bills: readonly BillSnapshotRecord[]
  tableCodeById: ReadonlyMap<string, string>
  canAcceptFn: (bill: BillSnapshotRecord) => boolean
  acceptingBillId: string | null
  errorMessage?: string | null
  timeZone?: string
  onAccept: (billId: string) => void
  onView: (billId: string) => void
}

export function IncomingBillsList({
  bills,
  tableCodeById,
  canAcceptFn,
  acceptingBillId,
  errorMessage = null,
  timeZone,
  onAccept,
  onView,
}: IncomingBillsListProps) {
  const { t } = useTranslation()

  return (
    <section aria-label={t('pos.bill.incomingHeading')} className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between">
        <h2 className="text-h3 font-semibold text-ink">{t('pos.bill.incomingHeading')}</h2>
        <span className="rounded-full bg-violet-soft px-2.5 py-0.5 text-caption font-semibold text-violet-ink tabular-nums">
          {bills.length}
        </span>
      </div>

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-card bg-danger-soft px-3 py-2 text-body-sm text-danger-ink"
        >
          <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      ) : null}

      {bills.length === 0 ? (
        <EmptyState
          icon={<Inbox />}
          title={t('pos.bill.noIncomingTitle')}
          description={t('pos.bill.noIncomingHint')}
        />
      ) : (
        <BillList>
          {bills.map((b) => (
            <BillRow
              key={b.bill_id}
              billRef={b.bill_ref}
              tableCode={tableCodeById.get(b.table_id) ?? b.table_id}
              caption={[
                b.customer_name,
                b.last_event_at
                  ? t('pos.table.updatedAt', { time: formatTimeHhMm(b.last_event_at, timeZone) })
                  : null,
              ]
                .filter(Boolean)
                .join(' · ')}
              total={estimateBillGross(b, b.items)}
              onOpen={() => onView(b.bill_id)}
              action={
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  disabled={!canAcceptFn(b)}
                  loading={acceptingBillId === b.bill_id}
                  leadingIcon={<Check className="size-4" aria-hidden="true" />}
                  onClick={() => onAccept(b.bill_id)}
                >
                  {t('pos.bill.acceptButton')}
                </Button>
              }
            />
          ))}
        </BillList>
      )}
    </section>
  )
}
