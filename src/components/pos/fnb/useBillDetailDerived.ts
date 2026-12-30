import { useMemo } from 'react'
import type { BillPanelItemView } from '~/components/pos/fnb/BillItemRow'
import type { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import { canEditBill, canHandOver, canPay } from '~/pos/domain/bill-guards'
import type { BillTaxLookup } from '~/pos/domain/bill-tax'
import { computeBillTotals, computeEqualShareTotals } from '~/pos/domain/bill-totals'
import { toBillPanelItemView } from './bill-panel-items'
import type { useBillDetailData } from './useBillDetailData'

type BillDetailData = ReturnType<typeof useBillDetailData>
type ShellDevice = ReturnType<typeof usePosShellActions>['device']

export interface BillDetailDerivedInput {
  localBill: BillDetailData['localBill']
  snapshotBill: BillDetailData['snapshotBill']
  parentLocalBill: BillDetailData['parentLocalBill']
  registers: BillDetailData['registers']
  configState: BillDetailData['configState']
  pendingOutboxCount: BillDetailData['pendingOutboxCount']
  device: ShellDevice
  isOnline: boolean
  hasOpenShift: boolean
  taxLookup?: BillTaxLookup
}

/**
 * Pure derivations of the bill detail screen: which bill is shown (local vs server snapshot), what the
 * current device may do with it, and its totals. No state and no side effects.
 */
export function useBillDetailDerived(input: BillDetailDerivedInput) {
  const {
    localBill,
    snapshotBill,
    parentLocalBill,
    registers,
    configState,
    pendingOutboxCount,
    device,
    isOnline,
    hasOpenShift,
    taxLookup,
  } = input

  const activeSource = useMemo(() => {
    if (localBill && (!snapshotBill || localBill.bill.last_event_seq >= snapshotBill.last_event_seq)) {
      return { kind: 'local' as const, data: localBill }
    }
    if (snapshotBill) {
      return { kind: 'snapshot' as const, data: snapshotBill }
    }
    if (localBill) return { kind: 'local' as const, data: localBill }
    return null
  }, [localBill, snapshotBill])

  const viewBill = activeSource?.kind === 'local' ? activeSource.data.bill : activeSource?.data
  const editCheck = useMemo(() => {
    if (!viewBill || !device) return { ok: false as const, reason: 'CLOSED' as const }
    return canEditBill(
      {
        status: viewBill.status,
        lease_device_id: viewBill.lease_device_id,
        handover_status: viewBill.handover_status,
      },
      device.device_id,
    )
  }, [device, viewBill])

  const isEqualShare =
    viewBill?.split_mode === 'EQUAL' &&
    Boolean(localBill?.bill.share_index) &&
    Boolean(localBill?.bill.share_count)

  const panelItems: BillPanelItemView[] = useMemo(() => {
    if (isEqualShare && parentLocalBill) {
      return parentLocalBill.items.map(toBillPanelItemView)
    }
    if (!activeSource) return []
    if (activeSource.kind === 'local') {
      return activeSource.data.items.map(toBillPanelItemView)
    }
    return activeSource.data.items.map(toBillPanelItemView)
  }, [activeSource, isEqualShare, parentLocalBill])

  const effectiveConfig = useMemo(() => {
    if (configState?.ok) {
      return { config: configState.config, cashRoundingUnit: configState.cashRoundingUnit }
    }
    return {
      config: {
        priceTaxMode: 'EXCLUSIVE' as const,
        taxProfile: 'NONE' as const,
        taxRate: '0',
        serviceChargeEnabled: false,
        serviceChargeRate: '0',
        serviceChargeTaxable: true,
      },
      cashRoundingUnit: 100 as const,
    }
  }, [configState])

  const totals = useMemo(() => {
    if (
      isEqualShare &&
      parentLocalBill &&
      localBill?.bill.share_index &&
      localBill?.bill.share_count
    ) {
      const shareTotals = computeEqualShareTotals({
        parentBill: parentLocalBill.bill,
        parentItems: parentLocalBill.items,
        shareIndex: localBill.bill.share_index,
        shareCount: localBill.bill.share_count,
        config: effectiveConfig.config,
        cashRoundingUnit: effectiveConfig.cashRoundingUnit,
        taxLookup,
      })
      if (shareTotals) return shareTotals
    }
    if (!viewBill) {
      return computeBillTotals({
        bill: { bill_discount_type: null, bill_discount_pct: null, bill_discount_input: null },
        items: [],
        config: effectiveConfig.config,
        cashRoundingUnit: effectiveConfig.cashRoundingUnit,
        taxLookup,
      })
    }
    return computeBillTotals({
      bill: viewBill,
      items: activeSource?.kind === 'local' ? activeSource.data.items : activeSource!.data.items,
      config: effectiveConfig.config,
      cashRoundingUnit: effectiveConfig.cashRoundingUnit,
      taxLookup,
    })
  }, [
    activeSource,
    effectiveConfig,
    isEqualShare,
    localBill?.bill.share_count,
    localBill?.bill.share_index,
    parentLocalBill,
    taxLookup,
    viewBill,
  ])

  const cashierRegisters = useMemo(
    () =>
      registers.filter(
        (r) =>
          r.register_type === 'CASHIER' &&
          r.id !== device?.register_id &&
          !r.deleted_at &&
          r.status !== 'INACTIVE',
      ),
    [device?.register_id, registers],
  )

  const handoverCheck = useMemo(() => {
    if (!viewBill || !device) {
      return { ok: false as const, reason: 'CLOSED' as const }
    }
    return canHandOver(
      {
        status: viewBill.status,
        lease_device_id: viewBill.lease_device_id,
        handover_status: viewBill.handover_status,
      },
      {
        deviceId: device.device_id,
        isOnline,
        pendingOutboxCount,
        hasOtherActiveCashier: cashierRegisters.length > 0,
      },
    )
  }, [cashierRegisters.length, device, isOnline, pendingOutboxCount, viewBill])

  const canPayBill = useMemo(() => {
    if (!viewBill || !device) return false
    return canPay(
      {
        status: viewBill.status,
        lease_device_id: viewBill.lease_device_id,
        lease_register_id: viewBill.lease_register_id,
        handover_status: viewBill.handover_status,
        split_mode: viewBill.split_mode ?? null,
      },
      {
        deviceId: device.device_id,
        registerId: device.register_id,
        registerType: device.register_type,
        hasOpenShift,
        activeItemCount: totals.activeItemCount,
      },
    )
  }, [device, hasOpenShift, totals.activeItemCount, viewBill])

  return {
    activeSource,
    viewBill,
    editCheck,
    isEqualShare,
    panelItems,
    effectiveConfig,
    totals,
    cashierRegisters,
    handoverCheck,
    canPayBill,
  }
}
