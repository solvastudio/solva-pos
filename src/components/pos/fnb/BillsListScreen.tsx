import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BillList, BillRow } from '~/components/pos/fnb/BillRow'
import { IncomingBillsList } from '~/components/pos/fnb/IncomingBillsList'
import { formatTimeHhMm } from '~/components/pos/fnb/TableCard'
import { PosWorkspaceShell } from '~/components/pos/shell/PosWorkspaceShell'
import { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import { Chip } from '~/components/ui/Chip'
import { EmptyState } from '~/components/ui/EmptyState'
import { ReceiptText } from '~/components/ui/icons'
import { Tabs } from '~/components/ui/Tabs'
import { useToast } from '~/components/ui/Toast'
import type { BootResult } from '~/pos/boot/boot'
import type { BillRecord } from '~/pos/db/types'
import { observeLocalBillsWithItems, type LocalBillWithItems } from '~/pos/data/bill.repo'
import { can } from '~/pos/session/permissions'
import { canAccept } from '~/pos/domain/bill-guards'
import { estimateBillGross } from '~/pos/domain/bill-totals'
import { useSyncState } from '~/pos/hooks/use-sync-state'
import { useTablesAndBills } from '~/pos/hooks/use-tables-and-bills'
import { reportLoadFailure } from '~/pos/state/load-failure'
import { acceptBillClient } from '~/pos/sync/handover-client'

export interface BillsListScreenProps {
  tenant: string
  bootResult: BootResult
}

// An equal-split share borrows its parent's items.
function itemsBillId(b: BillRecord): string {
  return b.split_mode === 'EQUAL' && b.parent_bill_id ? b.parent_bill_id : b.id
}

export function BillsListScreen({ tenant, bootResult }: BillsListScreenProps) {
  const { t } = useTranslation()
  const { show: showToast } = useToast()
  const shell = usePosShellActions(tenant, bootResult)
  const { tables, localBills, snapshots } = useTablesAndBills(shell.db, shell.device?.outlet_id)
  const { syncState } = useSyncState()

  const [filter, setFilter] = useState<'MINE' | 'OTHER'>('MINE')
  const [acceptingBillId, setAcceptingBillId] = useState<string | null>(null)
  const [acceptError, setAcceptError] = useState<string | null>(null)

  const isOnline = syncState.conn !== 'OFFLINE'
  const regId = shell.device?.register_id ?? ''
  const regType = shell.device?.register_type === 'WAITER' ? 'WAITER' : 'CASHIER'

  const tableCodeById = useMemo(
    () => new Map(tables.map((tbl) => [tbl.id, tbl.code])),
    [tables],
  )

  const incomingBills = useMemo(
    () =>
      snapshots.filter(
        (s) =>
          s.status === 'OPEN' &&
          s.handover_status === 'PENDING' &&
          s.handover_target_register_id === regId,
      ),
    [regId, snapshots],
  )

  const myOpenBills = useMemo(() => {
    const devId = shell.device?.device_id ?? ''
    return localBills.filter((b) => b.status === 'OPEN' && b.lease_device_id === devId)
  }, [localBills, shell.device?.device_id])

  const [ownBills, setOwnBills] = useState<ReadonlyMap<string, LocalBillWithItems>>(new Map())

  useEffect(() => {
    if (!shell.db) return
    const sub = observeLocalBillsWithItems(shell.db, myOpenBills.map(itemsBillId)).subscribe({
      next: setOwnBills,
      error: reportLoadFailure,
    })
    return () => sub.unsubscribe()
  }, [shell.db, myOpenBills])

  const openBill = (billId: string) =>
    void shell.navigate({ to: '/$tenant/pos/bill/$billId', params: { billId } })

  async function handleAccept(billId: string) {
    if (!shell.db || !shell.sessionStaff) return
    setAcceptError(null)
    setAcceptingBillId(billId)
    try {
      const res = await acceptBillClient(
        shell.db,
        { billId, staffId: shell.sessionStaff.staffId },
        { isOnline: () => isOnline },
      )
      if (!res.ok) {
        setAcceptError(
          res.code === 'HANDOVER_NOT_PENDING'
            ? t('pos.handover.errorNotPending')
            : t('pos.handover.errorGeneric'),
        )
        shell.handleSyncNow()
        return
      }
      showToast({ tone: 'success', message: t('pos.handover.acceptedToast') })
      shell.handleSyncNow()
      void shell.navigate({ to: '/$tenant/pos/bill/$billId', params: { billId } })
    } finally {
      setAcceptingBillId(null)
    }
  }

  return (
    <PosWorkspaceShell
      tenantName={shell.tenantName}
      tenantSlug={shell.cleanSlug}
      outletLabel={shell.outletLabel}
      staffName={shell.staffName}
      shiftOpen={Boolean(shell.openShift)}
      registerType={shell.device?.register_type}
      activeNav="bills"
      onSyncNow={shell.handleSyncNow}
      onLocaleChange={shell.handleLocaleChange}
      onLockScreen={() => void shell.handleLockScreen()}
      onSwitchStaff={shell.handleSwitchStaff}
    >
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4">
        <h1 className="text-h2 font-semibold text-ink">{t('pos.bill.title')}</h1>

        {regType === 'CASHIER' && can('acceptBill') ? (
          <IncomingBillsList
            bills={incomingBills}
            tableCodeById={tableCodeById}
            canAcceptFn={(b) => canAccept(b, { registerId: regId, registerType: regType, isOnline })}
            acceptingBillId={acceptingBillId}
            errorMessage={acceptError}
            timeZone={shell.outlet?.timezone}
            onAccept={(id) => void handleAccept(id)}
            onView={openBill}
          />
        ) : null}

        <div className="flex flex-col gap-3">
          <Tabs
            ariaLabel={t('pos.bill.title')}
            value={filter}
            onValueChange={(value) => setFilter(value as 'MINE' | 'OTHER')}
            items={[
              { value: 'MINE', label: t('pos.bill.filterMine'), badge: myOpenBills.length },
              { value: 'OTHER', label: t('pos.bill.filterOther'), badge: snapshots.length },
            ]}
          />

          {(filter === 'MINE' ? myOpenBills : snapshots).length === 0 ? (
            <EmptyState
              icon={<ReceiptText />}
              title={t('pos.bill.noBillsTitle')}
              description={t(filter === 'MINE' ? 'pos.bill.noBillsMineHint' : 'pos.bill.noBillsOtherHint')}
            />
          ) : filter === 'MINE' ? (
            <BillList>
              {myOpenBills.map((b) => (
                <BillRow
                  key={b.id}
                  billRef={b.bill_ref}
                  tableCode={tableCodeById.get(b.table_id) ?? b.table_id}
                  caption={b.customer_name ?? ''}
                  total={estimateBillGross(b, ownBills.get(itemsBillId(b))?.items)}
                  chip={
                    b.is_awaiting_payment ? (
                      <Chip status="table_awaiting_payment" size="sm" label={t('pos.table.statusAwaitingPayment')} />
                    ) : null
                  }
                  onOpen={() => openBill(b.id)}
                />
              ))}
            </BillList>
          ) : (
            <BillList>
              {snapshots.map((b) => (
                <BillRow
                  key={b.bill_id}
                  billRef={b.bill_ref}
                  tableCode={tableCodeById.get(b.table_id) ?? b.table_id}
                  caption={[
                    b.customer_name,
                    b.last_event_at
                      ? t('pos.table.updatedAt', { time: formatTimeHhMm(b.last_event_at, shell.outlet?.timezone) })
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  total={estimateBillGross(b, b.items)}
                  chip={<Chip status="lease_other" size="sm" label={t('pos.table.statusLockedOther')} />}
                  onOpen={() => openBill(b.bill_id)}
                />
              ))}
            </BillList>
          )}
        </div>
      </div>
    </PosWorkspaceShell>
  )
}
