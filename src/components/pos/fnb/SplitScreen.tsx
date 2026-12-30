import { useEffect, useMemo, useState } from 'react'
import { useReturnTo } from '~/hooks/use-return-to'
import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import { reportActionError } from '~/components/pos/report-action-error'
import { LeaveGuard } from '~/components/pos/LeaveGuard'
import { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { Segmented } from '~/components/ui/Segmented'
import { useToast } from '~/components/ui/Toast'
import { Minus, Plus } from '~/components/ui/icons'
import {
  businessDate,
  formatMoney,
  formatQtyText,
  toMoney,
  type CashRoundingUnit,
  type OutletTimezone,
} from '~/lib/kernel'
import type { SaleConfigSnapshot } from '~/lib/sales-calc'
import type { BootResult } from '~/pos/boot/boot'
import { getLocalBillWithItems, type LocalBillWithItems } from '~/pos/data/bill.repo'
import { splitBillLocal } from '~/pos/data/bill-split.repo'
import { getOutlet } from '~/pos/data/master.repo'
import { buildConfigSnapshot } from '~/pos/domain/config-snapshot'
import {
  buildSplitChildren,
  canSplitBill,
  previewEqualSplit,
  previewGroupSplit,
  resizeSplit,
  splitGroups,
  stepQtyRow,
  validateItemPartition,
  validateQtyPartition,
  type SplitModeUi,
} from '~/pos/domain/split-ui'
import { useBillTaxLookup } from '~/pos/hooks/use-bill-tax-lookup'
import { reportLoadFailure } from '~/pos/state/load-failure'

export interface SplitScreenProps {
  tenant: string
  billId: string
  bootResult: BootResult
}

export function SplitScreen({ tenant, billId, bootResult }: SplitScreenProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const { show: showToast } = useToast()
  const shell = usePosShellActions(tenant, bootResult)
  const returnTo = useReturnTo(tenant)
  const db = bootResult.kind === 'READY' ? bootResult.db : null
  const device = bootResult.kind === 'READY' ? bootResult.device : null
  const staff = shell.sessionStaff

  const [billData, setBillData] = useState<LocalBillWithItems | null>(null)
  const [config, setConfig] = useState<{ config: SaleConfigSnapshot; rounding: CashRoundingUnit }>({
    config: {
      priceTaxMode: 'EXCLUSIVE',
      taxProfile: 'NONE',
      taxRate: '0',
      serviceChargeEnabled: false,
      serviceChargeRate: '0',
      serviceChargeTaxable: true,
    },
    rounding: 100,
  })
  const [mode, setMode] = useState<SplitModeUi>('EQUAL')
  const [groupCount, setGroupCount] = useState(2)
  const [itemAssign, setItemAssign] = useState<Map<string, number>>(new Map())
  const [qtyMatrix, setQtyMatrix] = useState<Map<string, string[]>>(new Map())
  const [submitting, setSubmitting] = useState(false)
  const [touched, setTouched] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const taxLookup = useBillTaxLookup(db, device?.outlet_id ?? null)

  useEffect(() => {
    if (!db || !device) return
    let cancelled = false
    void Promise.all([getLocalBillWithItems(db, billId), getOutlet(db, device.outlet_id)]).then(
      async ([loaded, outlet]) => {
        if (cancelled) return
        setBillData(loaded)
        if (loaded) {
          const active = loaded.items.filter((i) => i.status === 'ACTIVE')
          const initAssign = new Map<string, number>()
          const initQty = new Map<string, string[]>()
          active.forEach((it, idx) => {
            initAssign.set(it.id, idx % 2)
            initQty.set(it.id, [it.qty, '0'])
          })
          setItemAssign(initAssign)
          setQtyMatrix(initQty)
        }
        if (outlet) {
          const bDate = businessDate(
            new Date().toISOString(),
            outlet.timezone as OutletTimezone,
            outlet.day_cutoff_time.slice(0, 5),
          )
          const cfg = await buildConfigSnapshot(db, { outletId: outlet.id, businessDate: bDate })
          if (!cancelled && cfg.ok) {
            setConfig({ config: cfg.config, rounding: cfg.cashRoundingUnit })
          }
        }
      },
    )
      .catch((err: unknown) => {
        if (!cancelled) reportLoadFailure(err)
      })
    return () => {
      cancelled = true
    }
  }, [billId, db, device])

  const activeItems = useMemo(
    () => billData?.items.filter((it) => it.status === 'ACTIVE') ?? [],
    [billData],
  )

  function handleChangeGroupCount(nextCount: number) {
    setTouched(true)
    const next = resizeSplit(activeItems.map((it) => it.id), itemAssign, qtyMatrix, nextCount)
    setGroupCount(next.groupCount)
    setItemAssign(next.itemAssign)
    setQtyMatrix(next.qtyMatrix)
  }

  function stepQtySplit(itemId: string, maxQty: string, groupIdx: number, delta: 1 | -1) {
    setTouched(true)
    setQtyMatrix((prev) => {
      const row = prev.get(itemId) ?? Array.from({ length: groupCount }, () => '0')
      const nextRow = stepQtyRow(row, groupIdx, delta, maxQty)
      return nextRow ? new Map(prev).set(itemId, nextRow) : prev
    })
  }

  const isValidSplit = useMemo(() => {
    if (!billData || !device) return false
    if (!canSplitBill(billData.bill, activeItems, device.device_id)) return false
    if (mode === 'EQUAL') return activeItems.length >= 1 && groupCount >= 2
    if (mode === 'ITEM') return validateItemPartition(activeItems, itemAssign, groupCount)
    return validateQtyPartition(activeItems, qtyMatrix, groupCount)
  }, [activeItems, billData, device, groupCount, itemAssign, mode, qtyMatrix])

  const previews = useMemo(() => {
    if (!billData || activeItems.length === 0) return []
    if (mode === 'EQUAL') {
      return previewEqualSplit({
        bill: billData.bill,
        activeItems,
        shareCount: groupCount,
        config: config.config,
        cashRoundingUnit: config.rounding,
        taxLookup,
      })
    }
    return previewGroupSplit({
      bill: billData.bill,
      groups: splitGroups(mode, activeItems, itemAssign, qtyMatrix, groupCount),
      config: config.config,
      cashRoundingUnit: config.rounding,
      taxLookup,
    })
  }, [activeItems, billData, config, groupCount, itemAssign, mode, qtyMatrix, taxLookup])

  async function handleConfirmSplit() {
    if (!db || !billData || !staff || !isValidSplit) return
    setSubmitting(true)
    setErrorMsg(null)
    try {
      const res = await splitBillLocal(db, {
        parentBillId: billData.bill.id,
        splitMode: mode,
        children: buildSplitChildren(mode, activeItems, itemAssign, qtyMatrix, groupCount),
        staffId: staff.staffId,
      })

      showToast({ tone: 'success', message: t('pos.split.success') })
      const firstChildId = res.children[0]!.id
      await shell.navigate({
        to: '/$tenant/pos/bill/$billId',
        params: { billId: firstChildId },
        replace: true,
        ignoreBlocker: true,
      })
    } catch (err) {
      setErrorMsg(t(reportActionError(err, 'pos.split.failed')))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <div className="mx-auto flex h-full w-full max-w-4xl flex-col gap-4 overflow-y-auto p-4 phone:h-auto phone:overflow-visible phone:pb-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-h2 font-bold text-ink">
              {t('pos.split.title', { ref: billData?.bill.bill_ref ?? '' })}
            </h1>
            <p className="text-body-sm text-ink-soft">{t('pos.split.subtitle')}</p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="md"
            onClick={() =>
              returnTo(`/pos/bill/${billId}`)
            }
          >
            {t('common.back')}
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <Segmented
            ariaLabel={t('pos.split.modeLabel')}
            value={mode}
            onChange={(v) => setMode(v as SplitModeUi)}
            options={[
              { value: 'EQUAL', label: t('pos.split.modeEqual') },
              { value: 'ITEM', label: t('pos.split.modeItem') },
              { value: 'QTY', label: t('pos.split.modeQty') },
            ]}
          />

          <div className="flex items-center gap-2">
            <span className="text-label font-medium text-ink-soft">
              {t('pos.split.partsLabel')}
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={groupCount <= 2}
              onClick={() => handleChangeGroupCount(groupCount - 1)}
              aria-label={t('pos.split.fewerParts')}
            >
              <Minus className="size-4" aria-hidden="true" />
            </Button>
            <span className="min-w-8 text-center font-mono text-h3 font-bold tabular-nums">
              {groupCount}
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={groupCount >= 6}
              onClick={() => handleChangeGroupCount(groupCount + 1)}
              aria-label={t('pos.split.moreParts')}
            >
              <Plus className="size-4" aria-hidden="true" />
            </Button>
          </div>
        </div>

        {mode === 'ITEM' ? (
          <div className="flex flex-col gap-2">
            {activeItems.map((it) => (
              <Card key={it.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <div>
                  <div className="text-body font-semibold text-ink">{it.item_name}</div>
                  <div className="text-caption text-ink-soft">
                    {`${formatQtyText(it.qty, locale)} ${it.uom_code} × ${formatMoney(toMoney(it.unit_price), locale)}`}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {Array.from({ length: groupCount }, (_, gIdx) => (
                    <Button
                      key={gIdx}
                      type="button"
                      size="sm"
                      variant={itemAssign.get(it.id) === gIdx ? 'primary' : 'secondary'}
                      onClick={() => {
                        setTouched(true)
                        setItemAssign((prev) => {
                          const next = new Map(prev)
                          next.set(it.id, gIdx)
                          return next
                        })
                      }}
                    >
                      {t('pos.split.billChip', { index: gIdx + 1 })}
                    </Button>
                  ))}
                </div>
              </Card>
            ))}
          </div>
        ) : null}

        {mode === 'QTY' ? (
          <div className="flex flex-col gap-2">
            {activeItems.map((it) => {
              const row = qtyMatrix.get(it.id) ?? Array.from({ length: groupCount }, () => '0')
              return (
                <Card key={it.id} className="flex flex-col gap-2 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-body font-semibold text-ink">{it.item_name}</span>
                    <span className="font-mono text-caption text-ink-soft">
                      {t('pos.split.totalQtyHint', { qty: formatQtyText(it.qty, locale) })}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-3">
                    {row.map((val, gIdx) => (
                      <div key={gIdx} className="flex items-center gap-1.5 rounded-card border border-line px-2 py-1">
                        <span className="text-caption font-semibold text-ink-soft">
                          {t('pos.split.billChip', { index: gIdx + 1 })}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => stepQtySplit(it.id, it.qty, gIdx, -1)}
                          aria-label={`${it.item_name} -`}
                        >
                          <Minus className="size-3.5" aria-hidden="true" />
                        </Button>
                        <span className="min-w-6 text-center font-mono text-body font-semibold tabular-nums">
                          {formatQtyText(val, locale)}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => stepQtySplit(it.id, it.qty, gIdx, 1)}
                          aria-label={`${it.item_name} +`}
                        >
                          <Plus className="size-3.5" aria-hidden="true" />
                        </Button>
                      </div>
                    ))}
                  </div>
                </Card>
              )
            })}
          </div>
        ) : null}

        {previews.length > 0 ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {previews.map((p) => (
              <Card key={p.label} className="flex flex-col gap-1 p-3">
                <span className="font-mono text-caption font-semibold text-ink-soft">{p.label}</span>
                <span className="font-mono text-h3 font-bold text-ink tabular-nums">
                  {formatMoney(p.grandTotal, locale)}
                </span>
                <span className="text-caption text-ink-soft">
                  {t('pos.split.cashRoundedHint', { amount: formatMoney(p.cashTotal, locale) })}
                </span>
              </Card>
            ))}
          </div>
        ) : null}

        {errorMsg ? (
          <p role="alert" className="text-body-sm font-medium text-danger-ink">
            {errorMsg}
          </p>
        ) : null}

        <div className="flex justify-end gap-2 phone:sticky phone:bottom-0 phone:z-sticky phone:-mx-4 phone:border-t phone:border-line phone:bg-surface phone:px-4 phone:py-3">
          <Button
            type="button"
            variant="primary"
            size="lg"
            disabled={!isValidSplit || submitting}
            loading={submitting}
            onClick={() => void handleConfirmSplit()}
          >
            {t('pos.split.confirmButton')}
          </Button>
        </div>
      </div>
      <LeaveGuard when={touched} body={t('pos.leave.bodySplit')} />
    </>
  )
}
