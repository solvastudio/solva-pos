import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useFormIssues } from '~/hooks/use-form-issues'
import { useLang } from '~/hooks/use-lang'
import { PosWorkspaceShell } from '~/components/pos/shell/PosWorkspaceShell'
import { ReturnDoneCard } from '~/components/pos/returns/ReturnDoneCard'
import { ReturnLineCard } from '~/components/pos/returns/ReturnLineCard'
import { ReturnPreviewCard } from '~/components/pos/returns/ReturnPreviewCard'
import { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { Chip } from '~/components/ui/Chip'
import { EmptyState } from '~/components/ui/EmptyState'
import { Input } from '~/components/ui/Input'
import { QTY_INPUT_INVALID } from '~/components/ui/QtyInput'
import { Segmented } from '~/components/ui/Segmented'
import { Select } from '~/components/ui/Select'
import { Search, WifiOff } from '~/components/ui/icons'
import type { ReturnDisposition } from '~/lib/contracts'
import {
  businessDate,
  cmpQty,
  formatQtyText,
  parseQty,
  type IsoInstant,
  type OutletTimezone,
} from '~/lib/kernel'
import { type ReturnLineInput } from '~/lib/sales-calc'
import type { BootResult } from '~/pos/boot/boot'
import { getLocalNonCashRefunds, getLocalReturnedSumsBySaleLine } from '~/pos/data/credit-note.repo'
import { loadProductTypesBySku } from '~/pos/data/catalog.repo'
import { getOutlet, listActivePaymentMethods } from '~/pos/data/master.repo'
import {
  checkInvoiceOnServer,
  fetchRemoteInvoice,
  type ServerReturnCheck,
} from '~/pos/data/remote-invoice'
import { findLocalSaleByInvoiceNo, getSaleWithDetails } from '~/pos/data/sale.repo'
import type { PaymentMethodRecord } from '~/pos/db/types'
import { checkReturnEligibility } from '~/pos/domain/return-eligibility'
import { buildReturnLineInputs } from '~/pos/domain/return-line-inputs'
import { stepReturnQty } from '~/pos/domain/return-qty-step'
import { planRefund } from '~/pos/domain/return-refund'
import {
  createCreditNote,
  CreateCreditNoteError,
  type CreateCreditNoteResult,
} from '~/pos/usecases/sales/create-credit-note'
import {
  normalizeLocalSale,
  normalizeRemoteInvoice,
  type NormalizedLine,
  type NormalizedSource,
} from '~/pos/domain/return-source'

const LazySupervisorPinDialog = lazy(() =>
  import('~/components/pos/SupervisorPinDialog').then((m) => ({
    default: m.SupervisorPinDialog,
  })),
)

export interface ReturnScreenProps {
  tenant: string
  saleId: string
  initialInvoiceNo?: string
  bootResult: BootResult
}

// NormalizedLine and NormalizedSource live in ~/pos/domain/return-source.

const RETURN_REASONS = [
  'DAMAGED',
  'EXPIRED',
  'WRONG_ITEM',
  'CUSTOMER_REQUEST',
  'OTHER',
] as const

export function ReturnScreen({
  tenant,
  saleId,
  initialInvoiceNo,
  bootResult,
}: ReturnScreenProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const shell = usePosShellActions(tenant, bootResult)

  const [lookupInput, setLookupInput] = useState(initialInvoiceNo ?? '')
  const [lookupStatus, setLookupStatus] = useState<
    'idle' | 'loading' | 'offline' | 'not_found' | 'error'
  >('idle')
  const [source, setSource] = useState<NormalizedSource | null>(null)
  const [serverCheck, setServerCheck] = useState<ServerReturnCheck>('CHECKED')
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodRecord[]>([])
  const [outletTimezone, setOutletTimezone] = useState<OutletTimezone>('Asia/Jakarta')
  const [outletCutoff, setOutletCutoff] = useState<string>('00:00')
  const [outletReady, setOutletReady] = useState(false)

  const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({})
  const [dispositions, setDispositions] = useState<Record<string, ReturnDisposition>>({})
  const [reasonCode, setReasonCode] = useState<string>('CUSTOMER_REQUEST')
  const [note, setNote] = useState('')
  const [refundChoice, setRefundChoice] = useState<'CASH' | 'ORIGINAL'>('CASH')
  const [approvalOpen, setApprovalOpen] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [doneResult, setDoneResult] = useState<CreateCreditNoteResult | null>(null)

  useEffect(() => {
    if (!shell.db || !shell.device) return
    let cancelled = false
    void Promise.all([
      listActivePaymentMethods(shell.db),
      getOutlet(shell.db, shell.device.outlet_id),
    ]).then(([methods, outlet]) => {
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
    return () => {
      cancelled = true
    }
  }, [shell.db, shell.device])

  const lookupSeqRef = useRef(0)

  function applySource(next: NormalizedSource, check: ServerReturnCheck) {
    setSource(next)
    setServerCheck(check)
    setQtyDrafts({})
    setDispositions({})
    setDoneResult(null)
    issues.reset()
  }

  async function readLocalSaleSource(
    id: string,
  ): Promise<{ source: NormalizedSource; check: ServerReturnCheck } | null> {
    if (!shell.db) return null
    const details = await getSaleWithDetails(shell.db, id)
    if (!details) return null
    // A voided invoice cannot be returned, so there is nothing to ask the server.
    let check: ServerReturnCheck = 'CHECKED'
    if (details.sale.status !== 'VOID') {
      const server = await checkInvoiceOnServer(shell.db, details.sale.invoice_no)
      if (server.invoice) {
        return { source: normalizeRemoteInvoice(server.invoice), check: server.check }
      }
      check = server.check
    }
    const priorMap = await getLocalReturnedSumsBySaleLine(
      shell.db,
      details.lines.map((l) => l.id),
    )
    const missingSkuIds = details.lines
      .filter((l) => !l.product_type && l.sku_id)
      .map((l) => l.sku_id!)
    const fallbackTypeBySku = await loadProductTypesBySku(shell.db, missingSkuIds)
    const refunds = await getLocalNonCashRefunds(
      shell.db,
      details.lines.map((l) => l.id),
    )
    return {
      source: normalizeLocalSale(details, priorMap, fallbackTypeBySku, refunds.byMethod),
      check,
    }
  }

  async function loadLocalSaleSource(id: string) {
    setLookupStatus('loading')
    const next = await readLocalSaleSource(id)
    setLookupStatus(next ? 'idle' : 'not_found')
    if (next) applySource(next.source, next.check)
  }

  async function runInvoiceLookup(invoiceNoRaw: string) {
    if (!shell.db) return
    const invoiceNo = invoiceNoRaw.trim()
    if (!invoiceNo) return
    lookupSeqRef.current += 1
    const seq = lookupSeqRef.current
    setLookupStatus('loading')
    setErrorMsg(null)

    try {
      const local = await findLocalSaleByInvoiceNo(shell.db, invoiceNo)
      if (local) {
        const next = await readLocalSaleSource(local.id)
        if (seq !== lookupSeqRef.current) return
        if (next) {
          applySource(next.source, next.check)
          setLookupStatus('idle')
        } else {
          setLookupStatus('not_found')
        }
        return
      }

      const remote = await fetchRemoteInvoice(shell.db, invoiceNo)
      if (seq !== lookupSeqRef.current) return
      if (remote.kind === 'ok') {
        applySource(normalizeRemoteInvoice(remote.data), 'CHECKED')
        setLookupStatus('idle')
        return
      }

      setSource(null)
      if (remote.kind === 'offline') setLookupStatus('offline')
      else if (remote.kind === 'not_found') setLookupStatus('not_found')
      else setLookupStatus('error')
    } catch {
      if (seq === lookupSeqRef.current) setLookupStatus('error')
    }
  }

  useEffect(() => {
    if (!shell.db) return
    if (saleId && saleId !== 'lookup') {
      void loadLocalSaleSource(saleId).catch(() => setLookupStatus('error'))
    } else if (initialInvoiceNo) {
      void runInvoiceLookup(initialInvoiceNo)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shell.db, saleId, initialInvoiceNo])

  const todayBusinessDate =
    shell.openShift?.business_date ??
    businessDate(
      new Date(shell.clockBounds.trustedNowMs).toISOString() as IsoInstant,
      outletTimezone,
      outletCutoff,
    )

  const eligibility = useMemo(() => {
    if (!source || !outletReady) return null
    return checkReturnEligibility({
      invoiceStatus: source.status,
      invoiceBusinessDate: source.businessDate,
      todayBusinessDate,
    })
  }, [source, todayBusinessDate, outletReady])

  const cashMethod = useMemo(
    () => paymentMethods.find((m) => m.kind === 'CASH') ?? null,
    [paymentMethods],
  )

  // Cash is always the fallback method; "original" adds the non-cash tenders in front of it.
  const activeRefundMethod = useMemo(
    () =>
      cashMethod
        ? { id: cashMethod.id, code: cashMethod.code, name: cashMethod.name, kind: 'CASH' as const }
        : null,
    [cashMethod],
  )

  const availableTenders = useMemo(
    () => source?.nonCashTenders.filter((x) => x.available > 0) ?? [],
    [source],
  )
  const tenders = refundChoice === 'ORIGINAL' ? availableTenders : undefined

  const selectedLineInputs = useMemo(
    (): ReturnLineInput[] => (source ? buildReturnLineInputs(source.lines, qtyDrafts) : []),
    [source, qtyDrafts],
  )

  const plan = useMemo(() => {
    if (!source || !activeRefundMethod || selectedLineInputs.length === 0) return null
    return planRefund({
      lines: selectedLineInputs,
      priceTaxMode: source.priceTaxMode,
      cashRoundingUnit: source.cashRoundingUnit,
      method: activeRefundMethod,
      nonCashTenders: tenders,
    })
  }, [source, activeRefundMethod, selectedLineInputs, tenders])

  function stepLineQty(line: NormalizedLine, delta: number) {
    const next = stepReturnQty(
      qtyDrafts[line.saleLineId] ?? '0',
      delta,
      parseQty(line.remainingQty),
    )
    setQtyDrafts((prev) => ({ ...prev, [line.saleLineId]: next }))
  }

  async function handleApproved(res: { approverId: string; reason: string }) {
    if (!shell.db || !shell.sessionStaff || !source || !activeRefundMethod) return
    setErrorMsg(null)
    const linesReq = source.lines
      .map((l) => ({
        saleLineId: l.saleLineId,
        qtyReturn: (qtyDrafts[l.saleLineId] ?? '0').trim(),
        disposition: dispositions[l.saleLineId] ?? l.defaultDisposition,
      }))
      .filter((x) => {
        try {
          return cmpQty(parseQty(x.qtyReturn), parseQty('0')) > 0
        } catch {
          return false
        }
      })

    try {
      const result = await createCreditNote(shell.db, {
        source:
          source.sourceKind === 'LOCAL'
            ? { kind: 'LOCAL', saleId: source.localSaleId! }
            : { kind: 'REMOTE', invoice: source.remoteInvoice! },
        lines: linesReq,
        reasonCode,
        reasonText: note.trim() || res.reason || null,
        staffId: shell.sessionStaff.staffId,
        approverId: res.approverId,
        refundMethod: activeRefundMethod,
        toOriginalMethod: refundChoice === 'ORIGINAL',
        serverCheck,
      })
      setApprovalOpen(false)
      setDoneResult(result)
    } catch (err) {
      setApprovalOpen(false)
      if (err instanceof CreateCreditNoteError && err.code === 'SHIFT_REQUIRED') {
        setErrorMsg(t('pos.return.errorShiftRequired'))
      } else {
        // Another return or a void was saved meanwhile: reload so the invoice shows its real state.
        if (
          err instanceof CreateCreditNoteError &&
          (err.code === 'EXCEEDS_REMAINING_QTY' || err.code === 'INVOICE_VOIDED')
        ) {
          void runInvoiceLookup(source.invoiceNo)
        }
        setErrorMsg(t('pos.return.errorGeneric'))
      }
    }
  }

  const preview = plan?.calc ?? null
  const previewTotal = plan?.total ?? null

  // Per-line problems: unparsable text, or more than what is left to return.
  const lineErrors = new Map<string, string>()
  for (const line of source?.lines ?? []) {
    const raw = qtyDrafts[line.saleLineId] ?? ''
    if (raw === QTY_INPUT_INVALID) {
      lineErrors.set(line.saleLineId, '')
      continue
    }
    try {
      if (raw && cmpQty(parseQty(raw), parseQty(line.remainingQty)) > 0) {
        lineErrors.set(
          line.saleLineId,
          t('pos.return.qtyExceeds', { remaining: formatQtyText(line.remainingQty, locale) }),
        )
      }
    } catch {
      lineErrors.set(line.saleLineId, '')
    }
  }

  const formErrors: { field: string; focusId: string; message: string }[] = []
  if (!shell.openShift) {
    formErrors.push({ field: 'shift', focusId: 'return-submit', message: t('pos.return.errorShiftRequired') })
  }
  if (eligibility && !eligibility.ok) {
    formErrors.push({
      field: 'eligibility',
      focusId: 'return-submit',
      message:
        eligibility.reason === 'INVOICE_VOIDED'
          ? t('pos.return.voidedBanner')
          : t('pos.return.outsideWindowBanner'),
    })
  }
  if (!activeRefundMethod || !eligibility) {
    formErrors.push({ field: 'method', focusId: 'return-submit', message: t('pos.return.errorGeneric') })
  }
  for (const [saleLineId, message] of lineErrors) {
    formErrors.push({ field: saleLineId, focusId: `return-qty-${saleLineId}`, message })
  }
  if (selectedLineInputs.length === 0 && lineErrors.size === 0) {
    formErrors.push({ field: 'lines', focusId: 'return-submit', message: t('pos.return.noLinesSelectedHint') })
  }
  const issues = useFormIssues(formErrors)

  return (
    <PosWorkspaceShell
      tenantName={shell.tenantName}
      tenantSlug={shell.cleanSlug}
      outletLabel={shell.outletLabel}
      staffName={shell.staffName}
      shiftOpen={Boolean(shell.openShift)}
      activeNav="history"
      onSyncNow={shell.handleSyncNow}
      onLocaleChange={shell.handleLocaleChange}
      onLockScreen={() => void shell.handleLockScreen()}
      onSwitchStaff={shell.handleSwitchStaff}
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-h2 font-semibold text-ink">{t('pos.return.title')}</h1>
          <Button
            type="button"
            variant="secondary"
            size="md"
            onClick={() => void shell.navigate({ to: '/$tenant/pos/history' })}
          >
            {t('pos.return.backToHistory')}
          </Button>
        </div>

        {doneResult ? (
          <ReturnDoneCard
            cnNo={doneResult.creditNote.cn_no}
            totalRefund={doneResult.totalRefund}
            refundRows={doneResult.refunds}
            locale={locale}
            onNewReturn={() => {
              setDoneResult(null)
              setSource(null)
              setLookupInput('')
            }}
            onViewHistory={() => void shell.navigate({ to: '/$tenant/pos/history' })}
          />
        ) : (
          <>
            {saleId === 'lookup' ? (
              <Card className="flex flex-col gap-3 p-4">
                <label className="text-label font-medium text-ink" htmlFor="return-lookup-input">
                  {t('pos.return.lookupHeading')}
                </label>
                <div className="flex gap-2">
                  <Input
                    id="return-lookup-input"
                    value={lookupInput}
                    onChange={(e) => setLookupInput(e.target.value)}
                    placeholder={t('pos.return.lookupPlaceholder')}
                  />
                  <Button
                    type="button"
                    variant="primary"
                    size="lg"
                    loading={lookupStatus === 'loading'}
                    leadingIcon={<Search className="size-4" />}
                    onClick={() => void runInvoiceLookup(lookupInput)}
                  >
                    {t('pos.return.lookupButton')}
                  </Button>
                </div>
                {lookupStatus === 'not_found' ? (
                  <p className="text-body text-ink-soft">{t('pos.history.remoteNotFound')}</p>
                ) : null}
                {lookupStatus === 'error' ? (
                  <p className="text-body text-danger-ink">{t('pos.history.remoteError')}</p>
                ) : null}
              </Card>
            ) : null}

            {lookupStatus === 'offline' ? (
              <EmptyState
                icon={<WifiOff className="size-12" />}
                title={t('pos.return.offlineLookupTitle')}
                description={t('pos.return.offlineLookupDesc')}
                action={
                  <Button
                    type="button"
                    variant="primary"
                    size="md"
                    onClick={() => void runInvoiceLookup(lookupInput)}
                  >
                    {t('pos.return.retryLookup')}
                  </Button>
                }
              />
            ) : null}

            {lookupStatus === 'loading' && !source ? (
              <p className="text-body text-ink-soft" role="status">
                {t('pos.return.checkingServer')}
              </p>
            ) : null}

            {source ? (
              <>
                <Card className="flex flex-wrap items-center justify-between gap-2 p-4">
                  <div>
                    <span className="text-caption text-ink-soft">{t('pos.return.invoiceHeading')}</span>
                    <p className="font-mono text-h3 font-semibold text-ink">{source.invoiceNo}</p>
                  </div>
                  <Chip
                    status={source.status === 'VOID' ? 'void' : 'synced'}
                    label={
                      source.status === 'VOID'
                        ? t('pos.history.filterVoid')
                        : t('pos.history.filterPaid')
                    }
                  />
                </Card>

                {eligibility && !eligibility.ok ? (
                  <Card className="border-danger-line bg-danger-soft p-4 text-body font-medium text-danger-ink">
                    {eligibility.reason === 'INVOICE_VOIDED'
                      ? t('pos.return.voidedBanner')
                      : t('pos.return.outsideWindowBanner')}
                  </Card>
                ) : null}

                {serverCheck === 'SKIPPED' ? (
                  <Card className="border-warning-line bg-warning-soft p-4 text-body text-warning-ink">
                    {t('pos.return.serverCheckSkipped')}
                  </Card>
                ) : null}

                {errorMsg ? <p className="text-body text-danger-ink">{errorMsg}</p> : null}

                <div className="flex flex-col gap-3">
                  {source.lines.map((line) => (
                    <ReturnLineCard
                      key={line.saleLineId}
                      line={line}
                      inputId={`return-qty-${line.saleLineId}`}
                      error={
                        issues.has(line.saleLineId) ? lineErrors.get(line.saleLineId) : undefined
                      }
                      qtyDraft={qtyDrafts[line.saleLineId] ?? '0'}
                      disposition={dispositions[line.saleLineId] ?? line.defaultDisposition}
                      eligibilityOk={Boolean(eligibility?.ok)}
                      onStep={(delta) => stepLineQty(line, delta)}
                      onQtyChange={(value) =>
                        setQtyDrafts((prev) => ({ ...prev, [line.saleLineId]: value }))
                      }
                      onDispositionChange={(value) =>
                        setDispositions((prev) => ({ ...prev, [line.saleLineId]: value }))
                      }
                    />
                  ))}
                </div>

                <Card className="flex flex-col gap-3 p-4">
                  <div className="flex flex-col gap-1">
                    <label className="text-label font-medium text-ink" htmlFor="return-reason-select">
                      {t('pos.return.reasonLabel')}
                    </label>
                    <Select
                      id="return-reason-select"
                      value={reasonCode}
                      onValueChange={setReasonCode}
                      options={RETURN_REASONS.map((code) => ({
                        value: code,
                        label: t(`pos.return.reasons.${code}`),
                      }))}
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="text-label font-medium text-ink" htmlFor="return-note-input">
                      {t('pos.return.noteLabel')}
                    </label>
                    <Input
                      id="return-note-input"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder={t('pos.return.notePlaceholder')}
                    />
                  </div>

                  {availableTenders.length > 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-label font-medium text-ink">
                        {t('pos.return.refundMethodLabel')}
                      </span>
                      <Segmented
                        ariaLabel={t('pos.return.refundMethodLabel')}
                        size="sm"
                        value={refundChoice}
                        onChange={(v) => setRefundChoice(v as 'CASH' | 'ORIGINAL')}
                        options={[
                          { value: 'CASH', label: t('pos.return.refundCash') },
                          {
                            value: 'ORIGINAL',
                            label: t('pos.return.refundOriginal', {
                              name: availableTenders.map((x) => x.name).join(' + '),
                            }),
                          },
                        ]}
                      />
                    </div>
                  ) : null}
                </Card>

                <ReturnPreviewCard
                  preview={preview}
                  previewTotal={previewTotal}
                  refundRows={plan?.rows ?? []}
                  locale={locale}
                  errors={formErrors
                    .filter((e) => e.message && !lineErrors.has(e.field) && issues.has(e.field))
                    .map((e) => e.message)}
                  onSubmit={() => {
                    if (issues.guard()) setApprovalOpen(true)
                  }}
                />
              </>
            ) : null}
          </>
        )}
      </div>

      {approvalOpen && shell.db && shell.device && shell.sessionStaff ? (
        <Suspense fallback={null}>
          <LazySupervisorPinDialog
            open={approvalOpen}
            onOpenChange={setApprovalOpen}
            db={shell.db}
            outletId={shell.device.outlet_id}
            deviceId={shell.device.device_id}
            registerId={shell.device.register_id}
            requesterId={shell.sessionStaff.staffId}
            permission="return.approve"
            trustedNowMs={shell.clockBounds.trustedNowMs}
            maxSeenMs={shell.clockBounds.maxSeenMs}
            title={t('pos.return.approvalTitle')}
            onApproved={handleApproved}
          />
        </Suspense>
      ) : null}
    </PosWorkspaceShell>
  )
}
