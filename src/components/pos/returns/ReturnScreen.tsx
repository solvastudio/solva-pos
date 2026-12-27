import { lazy, Suspense, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useFormIssues } from '~/hooks/use-form-issues'
import { useLang } from '~/hooks/use-lang'
import { PosWorkspaceShell } from '~/components/pos/shell/PosWorkspaceShell'
import { ReturnDoneCard } from '~/components/pos/returns/ReturnDoneCard'
import { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import { useReturnSource } from '~/components/pos/returns/use-return-source'
import { Button } from '~/components/ui/Button'
import type { BootResult } from '~/pos/boot/boot'
import { checkReturnEligibility } from '~/pos/domain/return-eligibility'
import { useShiftStale } from '~/pos/hooks/use-shift-stale'
import { ReturnInvoiceForm } from './ReturnInvoiceForm'
import { ReturnLookupPanel } from './ReturnLookupPanel'
import { returnFormErrors } from './return-form-errors'
import { useReturnDraft } from './use-return-draft'
import { useReturnSetup } from './use-return-setup'
import { useReturnSubmit } from './use-return-submit'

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
  const { paymentMethods, outletReady, todayBusinessDate } = useReturnSetup(shell)

  const { source, serverCheck, lookupStatus, runInvoiceLookup, clearSource } = useReturnSource({
    db: shell.db,
    saleId,
    initialInvoiceNo,
    onLoaded: () => {
      draft.resetLines()
      submit.clearDone()
      issues.reset()
    },
    onLookupStart: () => submit.clearError(),
  })
  const draft = useReturnDraft(source, paymentMethods)
  const submit = useReturnSubmit({
    shell,
    source,
    serverCheck,
    draft,
    reloadInvoice: runInvoiceLookup,
  })
  const { doneResult } = submit

  const eligibility = useMemo(() => {
    if (!source || !outletReady) return null
    return checkReturnEligibility({
      invoiceStatus: source.status,
      invoiceBusinessDate: source.businessDate,
      todayBusinessDate,
    })
  }, [source, todayBusinessDate, outletReady])

  const stale = useShiftStale(shell.db, shell.openShift, shell.outlet)
  const { lineErrors, formErrors } = returnFormErrors(t, {
    locale,
    lines: source?.lines ?? [],
    qtyDrafts: draft.qtyDrafts,
    hasOpenShift: Boolean(shell.openShift),
    shiftStale: stale,
    eligibility,
    hasRefundMethod: Boolean(draft.activeRefundMethod),
    selectedCount: draft.selectedLineInputs.length,
  })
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
              submit.clearDone()
              clearSource()
              setLookupInput('')
            }}
            onViewHistory={() => void shell.navigate({ to: '/$tenant/pos/history' })}
          />
        ) : (
          <>
            <ReturnLookupPanel
              showSearch={saleId === 'lookup'}
              value={lookupInput}
              onChange={setLookupInput}
              onLookup={() => void runInvoiceLookup(lookupInput)}
              status={lookupStatus}
              hasSource={Boolean(source)}
            />

            {source ? (
              <ReturnInvoiceForm
                source={source}
                draft={draft}
                eligibility={eligibility}
                serverCheck={serverCheck}
                errorMsg={submit.errorMsg}
                lineError={(id) => (issues.has(id) ? lineErrors.get(id) : undefined)}
                errors={formErrors
                  .filter((e) => e.message && !lineErrors.has(e.field) && issues.has(e.field))
                  .map((e) => e.message)}
                locale={locale}
                onSubmit={() => {
                  if (issues.guard()) submit.setApprovalOpen(true)
                }}
              />
            ) : null}
          </>
        )}
      </div>

      {submit.approvalOpen && shell.db && shell.device && shell.sessionStaff ? (
        <Suspense fallback={null}>
          <LazySupervisorPinDialog
            open={submit.approvalOpen}
            onOpenChange={submit.setApprovalOpen}
            db={shell.db}
            outletId={shell.device.outlet_id}
            deviceId={shell.device.device_id}
            registerId={shell.device.register_id}
            requesterId={shell.sessionStaff.staffId}
            permission="return.approve"
            trustedNowMs={shell.clockBounds.trustedNowMs}
            maxSeenMs={shell.clockBounds.maxSeenMs}
            title={t('pos.return.approvalTitle')}
            onApproved={submit.handleApproved}
          />
        </Suspense>
      ) : null}
    </PosWorkspaceShell>
  )
}
