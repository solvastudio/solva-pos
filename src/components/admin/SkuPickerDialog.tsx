import { keepPreviousData, useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Checkbox, Chip, Dialog, EmptyState, Input, Search } from '~/components/ui'
import { useDebouncedValue } from '~/hooks/use-debounced-value'
import { SKU_PICKER_PAGE_SIZE, type SkuPickerOption, type SkuPickerPage } from '~/modules/catalog/shared'

const SEARCH_DEBOUNCE_MS = 250
const SEARCH_INPUT_ID = 'sku-picker-search'
/** Digits-only text of barcode length; the stock forms record such a scan as an unknown barcode. */
const SCAN_DIGITS = /^\d{8,14}$/

export interface SkuPickerDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  /** `multi` ticks several rows and confirms with a button; `single` picks the clicked row and closes. */
  mode: 'multi' | 'single'
  /** Prefix of the react-query key of this picker; the dialog appends the search text. Include the tenant slug. */
  queryKey: readonly unknown[]
  /** Fetches one page; `offset` is a multiple of SKU_PICKER_PAGE_SIZE. */
  fetchPage: (input: { search: string; offset: number }) => Promise<SkuPickerPage>
  /** SKUs already on the caller's list; they get an "already added" badge. */
  takenSkuIds?: ReadonlySet<string>
  /** True: taken SKUs cannot be picked (recipe, modifier). False: they stay pickable (stock documents). */
  lockTaken?: boolean
  /** Most SKUs the caller can still accept (remaining document lines); undefined means no limit. */
  maxSelectable?: number
  /** Receives the picked SKUs: all ticked rows (multi) or the clicked row (single). The dialog closes itself afterwards. */
  onConfirm: (picked: SkuPickerOption[]) => void
  /** Stock forms only: called with digits-only text (8-14 digits) when Enter finds no SKU at all. */
  onUnknownScan?: (barcode: string) => void
}

interface Notice {
  text: string
  tone: 'info' | 'error'
}

export function SkuPickerDialog({
  open,
  onOpenChange,
  title,
  mode,
  queryKey,
  fetchPage,
  takenSkuIds,
  lockTaken = false,
  maxSelectable,
  onConfirm,
  onUnknownScan,
}: SkuPickerDialogProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const [input, setInput] = useState('')
  const debounced = useDebouncedValue(input, SEARCH_DEBOUNCE_MS)
  // An emptied box shows the default list at once instead of waiting for the debounce.
  const search = input.trim() === '' ? '' : debounced.trim()

  const [selected, setSelected] = useState<Map<string, SkuPickerOption>>(() => new Map())
  const selectedRef = useRef(selected)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  // Scans run one after another; a new epoch (dialog opened again) drops scans still in flight.
  const scanChain = useRef<Promise<void>>(Promise.resolve())
  const epoch = useRef(0)

  function commit(next: Map<string, SkuPickerOption>) {
    selectedRef.current = next
    setSelected(next)
  }

  useEffect(() => {
    if (!open) return
    epoch.current += 1
    scanChain.current = Promise.resolve()
    setInput('')
    setNotice(null)
    setConfirmDiscard(false)
    selectedRef.current = new Map()
    setSelected(selectedRef.current)
  }, [open])

  const query = useInfiniteQuery({
    queryKey: [...queryKey, search],
    queryFn: ({ pageParam }) => fetchPage({ search, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.hasMore ? pages.length * SKU_PICKER_PAGE_SIZE : undefined),
    placeholderData: keepPreviousData,
    enabled: open,
  })

  const items = useMemo(() => {
    const seen = new Set<string>()
    const out: SkuPickerOption[] = []
    for (const page of query.data?.pages ?? []) {
      for (const item of page.items) {
        if (seen.has(item.skuId)) continue
        seen.add(item.skuId)
        out.push(item)
      }
    }
    return out
  }, [query.data])

  function isLocked(skuId: string): boolean {
    return lockTaken && (takenSkuIds?.has(skuId) ?? false)
  }

  function toggle(item: SkuPickerOption) {
    const current = selectedRef.current
    const next = new Map(current)
    if (next.delete(item.skuId)) {
      commit(next)
      setNotice(null)
      return
    }
    if (maxSelectable !== undefined && current.size >= maxSelectable) {
      setNotice({ text: t('admin.skuPicker.limitReached', { max: maxSelectable }), tone: 'error' })
      return
    }
    next.set(item.skuId, item)
    commit(next)
    setNotice(null)
  }

  function finish(picked: SkuPickerOption[]) {
    onConfirm(picked)
    onOpenChange(false)
  }

  function requestClose() {
    if (selectedRef.current.size > 0) setConfirmDiscard(true)
    else onOpenChange(false)
  }

  function discardAndClose() {
    selectedRef.current = new Map()
    setSelected(selectedRef.current)
    setConfirmDiscard(false)
    onOpenChange(false)
  }

  async function runScan(text: string, startedInEpoch: number) {
    let page: SkuPickerPage
    try {
      page = await queryClient.fetchQuery({
        queryKey: [...queryKey, 'scan', text],
        queryFn: () => fetchPage({ search: text, offset: 0 }),
        staleTime: 0,
      })
    } catch {
      if (epoch.current === startedInEpoch) {
        setInput((cur) => (cur === '' ? text : cur))
        setNotice({ text: t('admin.skuPicker.error'), tone: 'error' })
      }
      return
    }
    if (epoch.current !== startedInEpoch) return

    const exact = page.exactSkuId ? page.items.find((i) => i.skuId === page.exactSkuId) : undefined
    if (!exact) {
      // Other matches mean the user is searching, not scanning: put the text back (unless the user typed on).
      if (page.items.length > 0) {
        setInput((cur) => (cur === '' ? text : cur))
        return
      }
      setNotice({ text: t('admin.skuPicker.scanNotFound', { barcode: text }), tone: 'error' })
      if (onUnknownScan && SCAN_DIGITS.test(text)) onUnknownScan(text)
      return
    }

    if (mode === 'single') {
      if (isLocked(exact.skuId)) {
        setNotice({ text: t('admin.skuPicker.scanAlreadyAdded', { name: exact.productName }), tone: 'error' })
        return
      }
      finish([exact])
      return
    }
    if (isLocked(exact.skuId)) {
      setNotice({ text: t('admin.skuPicker.scanAlreadyAdded', { name: exact.productName }), tone: 'error' })
      return
    }
    if (selectedRef.current.has(exact.skuId)) {
      setNotice({ text: t('admin.skuPicker.scanAlreadySelected', { name: exact.productName }), tone: 'info' })
      return
    }
    if (maxSelectable !== undefined && selectedRef.current.size >= maxSelectable) {
      setNotice({ text: t('admin.skuPicker.limitReached', { max: maxSelectable }), tone: 'error' })
      return
    }
    const next = new Map(selectedRef.current)
    next.set(exact.skuId, exact)
    commit(next)
    setNotice({ text: t('admin.skuPicker.scanSelected', { name: exact.productName }), tone: 'info' })
  }

  function handleEnter() {
    const text = input.trim()
    // Barcodes and SKU codes contain no spaces and at least one digit; any other text is a word search, so Enter
    // leaves the box alone (clearing it would flash the default list).
    if (text === '' || /\s/.test(text) || !/\d/.test(text)) return
    // The box is emptied at once so the next fast scan does not append to this one; a plain search puts it back.
    setInput('')
    const startedInEpoch = epoch.current
    scanChain.current = scanChain.current.then(() => runScan(text, startedInEpoch)).catch(() => undefined)
  }

  const statusText =
    maxSelectable !== undefined
      ? t('admin.skuPicker.selectedWithRemaining', {
          selected: selected.size,
          remaining: Math.max(0, maxSelectable - selected.size),
        })
      : t('admin.skuPicker.selectedCount', { selected: selected.size })

  const retry = query.isFetchNextPageError ? () => void query.fetchNextPage() : () => void query.refetch()

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (next) onOpenChange(true)
          else requestClose()
        }}
        title={title}
        size="lg"
        variant="sheet"
        dirty={selected.size > 0}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          document.getElementById(SEARCH_INPUT_ID)?.focus()
        }}
        footer={
          <>
            {mode === 'multi' ? (
              <p role="status" className="text-body-sm text-ink-soft sm:mr-auto sm:self-center">
                {statusText}
              </p>
            ) : null}
            <Button variant="secondary" onClick={requestClose}>
              {t('admin.skuPicker.cancel')}
            </Button>
            {mode === 'multi' ? (
              <Button disabled={selected.size === 0} onClick={() => finish([...selected.values()])}>
                {t('admin.skuPicker.confirmAdd', { selected: selected.size })}
              </Button>
            ) : null}
          </>
        }
      >
        <div className="sticky top-0 z-10 bg-surface pb-3">
          <Input
            id={SEARCH_INPUT_ID}
            prefix={<Search className="size-5" aria-hidden="true" />}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
              e.preventDefault()
              handleEnter()
            }}
            placeholder={t('admin.skuPicker.searchPlaceholder')}
            aria-label={t('admin.skuPicker.searchLabel')}
            autoComplete="off"
          />
          {notice ? (
            <p
              role="status"
              className={notice.tone === 'error' ? 'mt-2 text-body-sm text-danger-ink' : 'mt-2 text-body-sm text-ink-soft'}
            >
              {notice.text}
            </p>
          ) : null}
        </div>

        <p role="status" className="sr-only">
          {t('admin.skuPicker.resultsStatus', { shown: items.length })}
        </p>

        {query.isPending ? (
          <p role="status" className="py-6 text-center text-body text-ink-soft">
            {t('admin.skuPicker.loading')}
          </p>
        ) : query.isError && items.length === 0 ? (
          <div className="py-6 text-center">
            <p className="text-body text-danger-ink">{t('admin.skuPicker.error')}</p>
            <Button variant="secondary" className="mt-3" onClick={retry}>
              {t('admin.skuPicker.retry')}
            </Button>
          </div>
        ) : items.length === 0 ? (
          <EmptyState title={t('admin.skuPicker.empty')} />
        ) : (
          <ul className={query.isPlaceholderData ? 'opacity-60' : undefined}>
            {items.map((item) => {
              const locked = isLocked(item.skuId)
              const taken = takenSkuIds?.has(item.skuId) ?? false
              const content = (
                <>
                  <p className="break-words text-body font-semibold text-ink">
                    {item.productName}
                    {item.variantLabel ? (
                      <span className="font-normal text-ink-soft"> — {item.variantLabel}</span>
                    ) : null}
                  </p>
                  <p className="text-body-sm text-ink-soft">
                    {item.skuCode} · {item.baseUomCode}
                  </p>
                  {taken || !item.trackStock || item.hasDormantRecipe ? (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {taken ? <Chip status="synced" size="sm" label={t('admin.skuPicker.alreadyAdded')} /> : null}
                      {!item.trackStock ? (
                        <Chip status="flag_warning" size="sm" label={t('admin.skuPicker.notTracked')} />
                      ) : null}
                      {item.hasDormantRecipe ? (
                        <Chip status="tag" size="sm" label={t('admin.skuPicker.dormantRecipe')} />
                      ) : null}
                    </div>
                  ) : null}
                </>
              )
              if (mode === 'single') {
                return (
                  <li key={item.skuId} className="border-b border-line">
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => finish([item])}
                      className="block min-h-11 w-full px-2 py-2 text-left hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:text-ink-disabled"
                    >
                      {content}
                    </button>
                  </li>
                )
              }
              return (
                <li
                  key={item.skuId}
                  className={`flex items-start gap-3 border-b border-line px-2 py-2 ${locked ? 'opacity-60' : ''}`}
                >
                  <Checkbox
                    id={`sku-picker-${item.skuId}`}
                    hideLabel
                    label={t('admin.skuPicker.rowLabel', { name: item.productName, code: item.skuCode })}
                    checked={selected.has(item.skuId)}
                    disabled={locked}
                    onCheckedChange={() => toggle(item)}
                  />
                  <div
                    role="presentation"
                    className={`min-w-0 flex-1 py-2 ${locked ? '' : 'cursor-pointer'}`}
                    onClick={() => {
                      if (!locked) toggle(item)
                    }}
                  >
                    {content}
                  </div>
                </li>
              )
            })}
          </ul>
        )}

        {query.isError && items.length > 0 ? (
          <div className="py-4 text-center">
            <p className="text-body text-danger-ink">{t('admin.skuPicker.error')}</p>
            <Button variant="secondary" className="mt-3" onClick={retry}>
              {t('admin.skuPicker.retry')}
            </Button>
          </div>
        ) : null}

        {query.hasNextPage && !query.isError ? (
          <div className="py-4 text-center">
            <Button
              variant="secondary"
              loading={query.isFetchingNextPage}
              onClick={() => void query.fetchNextPage()}
            >
              {t('admin.skuPicker.loadMore')}
            </Button>
          </div>
        ) : null}
      </Dialog>

      <Dialog
        open={confirmDiscard}
        onOpenChange={(next) => {
          if (!next) setConfirmDiscard(false)
        }}
        title={t('admin.skuPicker.discardTitle', { selected: selected.size })}
        description={t('admin.skuPicker.discardBody')}
        size="sm"
        alert
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmDiscard(false)}>
              {t('admin.skuPicker.discardKeep')}
            </Button>
            <Button variant="danger" onClick={discardAndClose}>
              {t('admin.skuPicker.discardConfirm')}
            </Button>
          </>
        }
      />
    </>
  )
}
