import { useMemo, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { TableGrid } from '~/components/pos/fnb/TableGrid'
import { reportActionError } from '~/components/pos/report-action-error'
import { InactiveUnitNotice } from '~/components/pos/shift/InactiveUnitNotice'
import { ShellNotice } from '~/components/pos/shell/shell-slots'
import { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import { Button } from '~/components/ui/Button'
import { Dialog } from '~/components/ui/Dialog'
import { Field } from '~/components/ui/Field'
import { Input } from '~/components/ui/Input'
import { useToast } from '~/components/ui/Toast'
import type { BootResult } from '~/pos/boot/boot'
import { can } from '~/pos/session/permissions'
import { BillRepoError, openBill } from '~/pos/data/bill.repo'
import { canOpenNewBill } from '~/pos/domain/unit-status'
import { useUnitInactive } from '~/pos/hooks/use-unit-inactive'
import type { FnbTableRecord } from '~/pos/db/types'
import { sumActiveLineGross } from '~/pos/domain/bill-totals'
import { groupBillsByTable, type DerivedTableStatus } from '~/pos/domain/table-status'
import { useTablesAndBills } from '~/pos/hooks/use-tables-and-bills'

export interface TablesScreenProps {
  tenant: string
  bootResult: BootResult
}

export function TablesScreen({ tenant, bootResult }: TablesScreenProps) {
  const { t } = useTranslation()
  const { show: showToast } = useToast()
  const shell = usePosShellActions(tenant, bootResult)
  const unitInactive = useUnitInactive(shell.db, shell.device)
  const mayOpenNewBill = canOpenNewBill(shell.openShift, unitInactive)
  const { tables, localBills, snapshots, loaded } = useTablesAndBills(shell.db, shell.device?.outlet_id)

  const [selectedArea, setSelectedArea] = useState<string | null>(null)
  const [openOnly, setOpenOnly] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')

  const [openModalTable, setOpenModalTable] = useState<FnbTableRecord | null>(null)
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [creatingBill, setCreatingBill] = useState(false)

  const [pickModal, setPickModal] = useState<{
    table: FnbTableRecord
    derived: DerivedTableStatus
  } | null>(null)

  const statusByTable = useMemo(() => {
    const devId = shell.device?.device_id ?? ''
    return groupBillsByTable(
      tables.map((tbl) => tbl.id),
      localBills,
      snapshots,
      devId,
    )
  }, [localBills, shell.device?.device_id, snapshots, tables])

  const totalsByTable = useMemo(() => {
    const map = new Map<string, number>()
    const snapById = new Map(snapshots.map((s) => [s.bill_id, s]))
    for (const [tableId, summary] of statusByTable.entries()) {
      const first = summary.bills[0]
      if (!first) continue
      const snap = snapById.get(first.billId)
      if (snap) {
        map.set(tableId, sumActiveLineGross(snap.items))
      }
    }
    return map
  }, [snapshots, statusByTable])

  function handleSelectTable(table: FnbTableRecord, derived: DerivedTableStatus) {
    if (derived.billCount === 0) {
      if (!mayOpenNewBill) {
        showToast({ tone: 'danger', message: t('pos.table.inactiveNewBill') })
        return
      }
      if (!can('editBill')) {
        showToast({ tone: 'danger', message: t('pos.bill.noPermission') })
        return
      }
      setCustomerName('')
      setCustomerPhone('')
      setOpenModalTable(table)
      return
    }
    if (derived.billCount === 1) {
      void shell.navigate({ to: '/$tenant/pos/bill/$billId', params: { billId: derived.bills[0]!.billId } })
      return
    }
    setPickModal({ table, derived })
  }

  async function handleConfirmOpenBill(e: FormEvent) {
    e.preventDefault()
    if (!shell.db || !shell.sessionStaff || !openModalTable) return
    setCreatingBill(true)
    try {
      const res = await openBill(shell.db, {
        tableId: openModalTable.id,
        staffId: shell.sessionStaff.staffId,
        customer:
          customerName.trim() || customerPhone.trim()
            ? {
                ...(customerName.trim() ? { name: customerName.trim() } : {}),
                ...(customerPhone.trim() ? { phone: customerPhone.trim() } : {}),
              }
            : undefined,
      })
      setOpenModalTable(null)
      void shell.navigate({ to: '/$tenant/pos/bill/$billId', params: { billId: res.bill.id } })
    } catch (err) {
      if (err instanceof BillRepoError && err.code === 'UNIT_INACTIVE') {
        setOpenModalTable(null)
        showToast({ tone: 'danger', message: t('pos.table.inactiveNewBill') })
        return
      }
      // The dialog stays open, so what the cashier typed is not lost.
      showToast({ tone: 'danger', message: t(reportActionError(err, 'pos.error.actionFailed')) })
    } finally {
      setCreatingBill(false)
    }
  }

  return (
    <>
      {!mayOpenNewBill ? (
        <ShellNotice>
          <div className="shrink-0 px-3 pt-3 sm:px-4">
            <InactiveUnitNotice textKey="pos.table.inactiveNewBill" />
          </div>
        </ShellNotice>
      ) : null}
      {loaded ? (
        <TableGrid
          tables={tables}
          statusByTable={statusByTable}
          totalsByTable={totalsByTable}
          selectedArea={selectedArea}
          openOnly={openOnly}
          searchQuery={searchQuery}
          timeZone={shell.outlet?.timezone}
          onAreaChange={setSelectedArea}
          onOpenOnlyChange={setOpenOnly}
          onSearchChange={setSearchQuery}
          onSelectTable={handleSelectTable}
        />
      ) : null}

      <Dialog
        open={openModalTable !== null}
        onOpenChange={(open) => {
          if (!open) setOpenModalTable(null)
        }}
        title={`${t('pos.bill.openBillTitle')} — ${openModalTable?.code ?? ''}`}
        size="sm"
      >
        <form onSubmit={(e) => void handleConfirmOpenBill(e)} className="flex flex-col gap-4">
          <Field htmlFor="open-bill-cust-name" label={t('pos.cart.customerNameLabel')}>
            <Input
              id="open-bill-cust-name"
              value={customerName}
              maxLength={80}
              onChange={(e) => setCustomerName(e.target.value)}
            />
          </Field>
          <Field htmlFor="open-bill-cust-phone" label={t('pos.cart.customerPhoneLabel')}>
            <Input
              id="open-bill-cust-phone"
              type="tel"
              value={customerPhone}
              maxLength={20}
              onChange={(e) => setCustomerPhone(e.target.value)}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" size="md" onClick={() => setOpenModalTable(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" size="md" loading={creatingBill}>
              {t('pos.table.openNewBillOnTable')}
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={pickModal !== null}
        onOpenChange={(open) => {
          if (!open) setPickModal(null)
        }}
        title={t('pos.table.pickBillTitle', { table: pickModal?.table.code ?? '' })}
        size="sm"
      >
        {pickModal ? (
          <div className="flex flex-col gap-2.5">
            {pickModal.derived.bills.map((b) => (
              <Button
                key={b.billId}
                type="button"
                variant="secondary"
                size="md"
                onClick={() => {
                  setPickModal(null)
                  void shell.navigate({ to: '/$tenant/pos/bill/$billId', params: { billId: b.billId } })
                }}
                className="justify-between"
              >
                <span className="font-mono font-semibold">{b.billRef}</span>
                <span className="text-caption text-ink-soft">
                  {b.isAwaitingPayment
                    ? t('pos.table.statusAwaitingPayment')
                    : b.leaseDeviceId === shell.device?.device_id
                      ? t('pos.bill.filterMine')
                      : t('pos.table.statusLockedOther')}
                </span>
              </Button>
            ))}

            {mayOpenNewBill ? (
              <Button
                type="button"
                variant="primary"
                size="md"
                onClick={() => {
                  const tbl = pickModal.table
                  setPickModal(null)
                  setCustomerName('')
                  setCustomerPhone('')
                  setOpenModalTable(tbl)
                }}
              >
                {t('pos.table.openNewBillOnTable')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </Dialog>
    </>
  )
}
