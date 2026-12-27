import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import { CreditNoteRow } from '~/components/pos/history/CreditNoteRow'
import { SyncChip } from '~/components/pos/history/SyncChip'
import { usePosMain } from '~/components/pos/shell/shell-slots'
import { useRememberedScroll, useRememberedState } from '~/components/pos/view-memory'
import { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { Chip } from '~/components/ui/Chip'
import { EmptyState } from '~/components/ui/EmptyState'
import { Input } from '~/components/ui/Input'
import { Segmented } from '~/components/ui/Segmented'
import { useToast } from '~/components/ui/Toast'
import { ReceiptText, Search, WifiOff } from '~/components/ui/icons'
import { businessDate, formatMoney, toMoney, type OutletTimezone } from '~/lib/kernel'
import type { BootResult } from '~/pos/boot/boot'
import { observeReturnOverview, type ReturnOverview } from '~/pos/data/credit-note.repo'
import { fetchRemoteInvoice } from '~/pos/data/remote-invoice'
import { observeLocalSales } from '~/pos/data/sale.repo'
import type { SaleRecord } from '~/pos/db/types'
import { kickActivePrintQueue } from '~/pos/printing/runtime'
import { reprintCreditNote } from '~/pos/usecases/print/reprint'
import { reportLoadFailure } from '~/pos/state/load-failure'

export interface HistoryListScreenProps {
  tenant: string
  bootResult: BootResult
}

const PAGE_SIZE = 100

export function HistoryListScreen({ tenant, bootResult }: HistoryListScreenProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const shell = usePosShellActions(tenant, bootResult)

  const { show: showToast } = useToast()
  // Kept per staff member, so coming back from a sale shows the list as it was left.
  const memory = `history:${shell.sessionStaff?.staffId ?? ''}`
  const [view, setView] = useRememberedState<'SALES' | 'CREDIT_NOTES'>(`${memory}:view`, 'SALES')
  const [searchQuery, setSearchQuery] = useRememberedState(`${memory}:search`, '')
  const [dateFilter, setDateFilter] = useRememberedState<'TODAY' | 'ALL'>(`${memory}:date`, 'TODAY')
  const [statusFilter, setStatusFilter] = useRememberedState<'ALL' | 'PAID' | 'VOID'>(
    `${memory}:status`,
    'ALL',
  )
  // A different view, filter or search is a different key, so it starts from the first page.
  const [visibleCount, setVisibleCount] = useRememberedState(
    `${memory}:count:${view}:${dateFilter}:${statusFilter}:${searchQuery}`,
    PAGE_SIZE,
  )
  const [returns, setReturns] = useState<ReturnOverview | null>(null)
  const [sales, setSales] = useState<SaleRecord[] | null>(null)
  const [remoteState, setRemoteState] = useState<
    | { kind: 'idle' }
    | { kind: 'loading' }
    | { kind: 'offline' }
    | { kind: 'not_found' }
    | { kind: 'error' }
  >({ kind: 'idle' })

  useEffect(() => {
    if (!shell.db) return
    const sub = observeLocalSales(shell.db).subscribe({
      next(rows) {
        setSales(rows)
      },
      error: reportLoadFailure,
    })
    return () => sub.unsubscribe()
  }, [shell.db])

  useEffect(() => {
    if (!shell.db) return
    const sub = observeReturnOverview(shell.db).subscribe({
      next(overview) {
        setReturns(overview)
      },
      error: reportLoadFailure,
    })
    return () => sub.unsubscribe()
  }, [shell.db])

  // Filter "Today" by actual outlet business date, not openShift.business_date (a shift left open from yesterday stays on yesterday's business_date).
  const todayBusinessDate = shell.outlet
    ? businessDate(
        new Date(shell.clockBounds.trustedNowMs).toISOString(),
        shell.outlet.timezone as OutletTimezone,
        shell.outlet.day_cutoff_time.slice(0, 5),
      )
    : new Date(shell.clockBounds.trustedNowMs).toISOString().slice(0, 10)

  const filteredSales = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return (sales ?? []).filter((s) => {
      if (dateFilter === 'TODAY' && s.business_date !== todayBusinessDate) return false
      if (statusFilter !== 'ALL' && s.status !== statusFilter) return false
      if (q.length > 0) {
        const cashier = (shell.staffMap.get(s.created_by) ?? '').toLowerCase()
        if (!s.invoice_no.toLowerCase().includes(q) && !cashier.includes(q)) return false
      }
      return true
    })
  }, [sales, dateFilter, todayBusinessDate, statusFilter, searchQuery, shell.staffMap])

  const filteredCreditNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return (returns?.creditNotes ?? []).filter((cn) => {
      if (dateFilter === 'TODAY' && cn.business_date !== todayBusinessDate) return false
      if (q.length === 0) return true
      return (
        cn.cn_no.toLowerCase().includes(q) || cn.original_invoice_no.toLowerCase().includes(q)
      )
    })
  }, [returns, dateFilter, todayBusinessDate, searchQuery])

  const loaded = view === 'SALES' ? sales !== null : returns !== null
  const total = view === 'SALES' ? filteredSales.length : filteredCreditNotes.length
  useRememberedScroll(`${memory}:scroll`, usePosMain(), loaded)

  async function handleReprintCreditNote(creditNoteId: string) {
    if (!shell.db) return
    await reprintCreditNote(shell.db, creditNoteId)
    void kickActivePrintQueue()
    showToast({ tone: 'info', message: t('pos.history.reprintQueued') })
  }

  const trimmedQuery = searchQuery.trim()
  const showRemoteCta = loaded && view === 'SALES' && trimmedQuery.length >= 4 && filteredSales.length === 0

  async function handleRemoteLookup() {
    if (!shell.db || !trimmedQuery) return
    setRemoteState({ kind: 'loading' })
    const res = await fetchRemoteInvoice(shell.db, trimmedQuery)
    if (res.kind === 'ok') {
      setRemoteState({ kind: 'idle' })
      void shell.navigate({
        to: '/$tenant/pos/return/$saleId',
        params: { saleId: 'lookup' },
        search: { invoiceNo: res.data.sale.invoice_no },
      })
      return
    }
    if (res.kind === 'offline') setRemoteState({ kind: 'offline' })
    else if (res.kind === 'not_found') setRemoteState({ kind: 'not_found' })
    else setRemoteState({ kind: 'error' })
  }

  return (
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-h2 font-semibold text-ink">{t('pos.history.title')}</h1>
          <Button
            type="button"
            variant="secondary"
            size="md"
            onClick={() =>
              void shell.navigate({ to: '/$tenant/pos/return/$saleId', params: { saleId: 'lookup' } })
            }
          >
            {t('pos.more.returnTitle')}
          </Button>
        </div>

        <Segmented
          ariaLabel={t('pos.history.viewLabel')}
          value={view}
          onChange={(v) => setView(v as 'SALES' | 'CREDIT_NOTES')}
          options={[
            { value: 'SALES', label: t('pos.history.viewSales') },
            { value: 'CREDIT_NOTES', label: t('pos.history.viewCreditNotes') },
          ]}
        />

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1">
            <Input
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value)
                if (remoteState.kind !== 'idle') setRemoteState({ kind: 'idle' })
              }}
              aria-label={t('pos.history.searchLabel')}
              placeholder={t('pos.history.searchPlaceholder')}
            />
          </div>

          <Segmented
            ariaLabel={t('pos.history.filterToday')}
            size="sm"
            value={dateFilter}
            onChange={(v) => setDateFilter(v as 'TODAY' | 'ALL')}
            options={[
              { value: 'TODAY', label: t('pos.history.filterToday') },
              { value: 'ALL', label: t('pos.history.filterAll') },
            ]}
          />

          {view === 'SALES' ? (
            <Segmented
              ariaLabel={t('pos.history.filterAllStatus')}
              size="sm"
              value={statusFilter}
              onChange={(v) => setStatusFilter(v as 'ALL' | 'PAID' | 'VOID')}
              options={[
                { value: 'ALL', label: t('pos.history.filterAllStatus') },
                { value: 'PAID', label: t('pos.history.filterPaid') },
                { value: 'VOID', label: t('pos.history.filterVoid') },
              ]}
            />
          ) : null}
        </div>

        {showRemoteCta ? (
          <Card className="flex flex-col gap-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-body text-ink-soft">{t('pos.history.remoteLookupPrompt')}</p>
              <Button
                type="button"
                variant="tonal"
                size="md"
                loading={remoteState.kind === 'loading'}
                leadingIcon={<Search className="size-4" />}
                onClick={() => void handleRemoteLookup()}
              >
                {t('pos.history.remoteLookupAction')}
              </Button>
            </div>
            {remoteState.kind === 'offline' ? (
              <div className="flex items-center gap-2 text-body text-warning-ink">
                <WifiOff className="size-4" />
                <span>{t('pos.history.remoteOfflineError')}</span>
              </div>
            ) : null}
            {remoteState.kind === 'not_found' ? (
              <p className="text-body text-ink-soft">{t('pos.history.remoteNotFound')}</p>
            ) : null}
            {remoteState.kind === 'error' ? (
              <p className="text-body text-danger-ink">{t('pos.history.remoteError')}</p>
            ) : null}
          </Card>
        ) : null}

        <h2 className="sr-only">{t('pos.history.summaryHeading')}</h2>
        {!loaded ? null : view === 'CREDIT_NOTES' ? (
          filteredCreditNotes.length === 0 ? (
            <EmptyState
              icon={<ReceiptText className="size-12" />}
              title={t('pos.history.creditNotesEmptyTitle')}
              description={t('pos.history.creditNotesEmptyDesc')}
            />
          ) : (
            <div className="flex flex-col gap-2">
              {filteredCreditNotes.slice(0, visibleCount).map((cn) => (
                <Card key={cn.id} className="p-4">
                  <CreditNoteRow
                    creditNote={cn}
                    timeZone={shell.outlet?.timezone}
                    onReprint={() => void handleReprintCreditNote(cn.id)}
                  />
                </Card>
              ))}
            </div>
          )
        ) : filteredSales.length === 0 ? (
          <EmptyState
            icon={<ReceiptText className="size-12" />}
            title={t('pos.history.emptyTitle')}
            description={t('pos.history.emptyDesc')}
          />
        ) : (
          <div className="flex flex-col gap-2">
            {filteredSales.slice(0, visibleCount).map((sale) => {
              const cashierName = shell.staffMap.get(sale.created_by) ?? sale.created_by
              return (
                <Card
                  key={sale.id}
                  className="flex flex-wrap items-center justify-between gap-3 p-4"
                >
                  <button
                    type="button"
                    className="flex flex-1 flex-wrap items-center justify-between gap-3 text-left"
                    onClick={() =>
                      void shell.navigate({ to: '/$tenant/pos/history/$saleId', params: { saleId: sale.id } })
                    }
                  >
                    <div className="flex flex-col gap-1">
                      <span className="font-mono text-label font-semibold text-ink">
                        {sale.invoice_no}
                      </span>
                      <span className="text-caption text-ink-soft">
                        {cashierName} · {new Date(sale.occurred_at).toLocaleTimeString(locale, {
                          hour: '2-digit',
                          minute: '2-digit',
                          timeZone: sale.outlet_timezone || shell.outlet?.timezone,
                        })}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {sale.status === 'VOID' ? (
                        <Chip status="void" label={t('pos.history.filterVoid')} />
                      ) : null}
                      {returns?.statusBySaleId.has(sale.id) ? (
                        <Chip
                          status="tag"
                          label={
                            returns?.statusBySaleId.get(sale.id) === 'FULL'
                              ? t('pos.history.returnFull')
                              : t('pos.history.returnPartial')
                          }
                        />
                      ) : null}
                      <SyncChip status={sale.sync_status} />
                      <span className="font-mono text-label font-semibold text-ink">
                        {formatMoney(toMoney(sale.total_due), locale)}
                      </span>
                    </div>
                  </button>
                </Card>
              )
            })}
          </div>
        )}
        {loaded && total > visibleCount ? (
          <Button
            type="button"
            variant="secondary"
            size="lg"
            onClick={() => setVisibleCount(visibleCount + PAGE_SIZE)}
          >
            {t('pos.history.loadMore')}
          </Button>
        ) : null}
      </div>
  )
}
