import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatBrowserDateTime } from '~/components/admin/audit/audit-time'
import {
  Button,
  DataTable,
  Dialog,
  Field,
  Input,
  Select,
  useToast,
  type DataTableColumn,
} from '~/components/ui'
import { listUnknownBarcodesFn } from '~/functions/catalog/catalog-read.fn'
import { unknownBarcodeActionFn } from '~/functions/catalog/catalog-write.fn'
import { useIsClient } from '~/hooks/use-is-client'
import { UNKNOWN_BARCODE_STATUS, type UnknownBarcodeStatus } from '~/lib/contracts'
import type { LocaleId } from '~/lib/kernel'
import type { UnknownBarcodeActionInput, UnknownBarcodeView } from '~/modules/catalog/shared'
import { ingredientOptionsQueryOptions } from '~/queries/catalog.queries'
import { outletOptionsQueryOptions } from '~/queries/identity.queries'
import { qk } from '~/queries/keys'

export interface UnknownBarcodesPanelProps {
  tenantSlug: string
}

export function UnknownBarcodesPanel({ tenantSlug }: UnknownBarcodesPanelProps) {
  const { t, i18n } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()
  const isClient = useIsClient()
  const locale: LocaleId = i18n.language === 'en-US' ? 'en-US' : 'id-ID'
  const filterId = useId()
  const translate = t as (k: string, p?: Record<string, string>) => string

  const [status, setStatus] = useState<UnknownBarcodeStatus>('OPEN')
  const [outletId, setOutletId] = useState('')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [registerTarget, setRegisterTarget] = useState<UnknownBarcodeView | null>(null)
  const [skuSearch, setSkuSearch] = useState('')
  const [selectedSkuId, setSelectedSkuId] = useState<string | null>(null)

  const filter = { status, ...(outletId ? { outletId } : {}) }
  const { data: rows = [], isLoading } = useQuery({
    queryKey: qk.unknownBarcodes(tenantSlug, filter),
    queryFn: () => listUnknownBarcodesFn({ data: filter }),
  })
  const { data: outlets = [] } = useQuery(outletOptionsQueryOptions(tenantSlug))
  const { data: skuOptions = [], isLoading: loadingSkus } = useQuery({
    ...ingredientOptionsQueryOptions(tenantSlug),
    enabled: registerTarget !== null,
  })

  const outletCodeById = useMemo(
    () => new Map(outlets.map((o) => [o.id, o.code] as const)),
    [outlets],
  )

  const filteredSkus = useMemo(() => {
    const q = skuSearch.trim().toLowerCase()
    const matches = q
      ? skuOptions.filter(
          (s) => s.productName.toLowerCase().includes(q) || s.skuCode.toLowerCase().includes(q),
        )
      : skuOptions
    return matches.slice(0, 20)
  }, [skuOptions, skuSearch])

  const actionMutation = useMutation({
    retry: 0,
    mutationFn: (vars: { data: UnknownBarcodeActionInput }) => unknownBarcodeActionFn(vars),
    onSuccess: (res, vars) => {
      if (!res.ok) {
        setErrorMsg(translate(res.errorKey, res.errorParams))
        return
      }
      setErrorMsg(null)
      queryClient.invalidateQueries({ queryKey: ['catalog', tenantSlug, 'unknown-barcodes'] })
      if (vars.data.action === 'ignore') {
        toast.show({ tone: 'success', message: t('admin.unknownBarcodes.ignored') })
      } else {
        setRegisterTarget(null)
        setSkuSearch('')
        setSelectedSkuId(null)
        toast.show({ tone: 'success', message: t('admin.unknownBarcodes.registered') })
      }
    },
    onError: (err) => setErrorMsg(err.message),
  })

  function openRegister(row: UnknownBarcodeView) {
    setErrorMsg(null)
    setSkuSearch('')
    setSelectedSkuId(null)
    setRegisterTarget(row)
  }

  function closeRegister() {
    setRegisterTarget(null)
    setSkuSearch('')
    setSelectedSkuId(null)
  }

  function renderActions(row: UnknownBarcodeView) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" onClick={() => openRegister(row)}>
          {t('admin.unknownBarcodes.register')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={actionMutation.isPending}
          onClick={() => {
            setErrorMsg(null)
            actionMutation.mutate({ data: { action: 'ignore', id: row.id } })
          }}
        >
          {t('admin.unknownBarcodes.ignore')}
        </Button>
      </div>
    )
  }

  const columns: DataTableColumn<UnknownBarcodeView>[] = [
    {
      id: 'barcode',
      header: t('admin.unknownBarcodes.colBarcode'),
      stickyFirst: true,
      cell: (r) => <span className="font-mono text-ink">{r.barcode}</span>,
    },
    {
      id: 'outlet',
      header: t('admin.unknownBarcodes.colOutlet'),
      cell: (r) => outletCodeById.get(r.outletId) ?? r.outletId,
    },
    {
      id: 'scanCount',
      header: t('admin.unknownBarcodes.colScanCount'),
      align: 'right',
      numeric: true,
      cell: (r) => <span className="tabular-nums">{r.scanCount}</span>,
    },
    {
      id: 'lastSeenAt',
      header: t('admin.unknownBarcodes.colLastSeen'),
      cell: (r) => (
        <span className="whitespace-nowrap tabular-nums text-body-sm text-ink-soft">
          {isClient ? formatBrowserDateTime(r.lastSeenAt, locale) : t('common.dash')}
        </span>
      ),
    },
  ]
  if (status === 'OPEN') {
    columns.push({
      id: 'actions',
      header: t('admin.unknownBarcodes.colActions'),
      hideOnMobileCard: true,
      cell: renderActions,
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:max-w-xl">
        <Field label={t('admin.unknownBarcodes.statusLabel')} htmlFor={`${filterId}-status`}>
          <Select
            id={`${filterId}-status`}
            value={status}
            onValueChange={(v) => setStatus(v as UnknownBarcodeStatus)}
            options={UNKNOWN_BARCODE_STATUS.map((s) => ({
              value: s,
              label: t(`admin.unknownBarcodes.status${s}` as never),
            }))}
          />
        </Field>
        <Field label={t('admin.unknownBarcodes.outletLabel')} htmlFor={`${filterId}-outlet`}>
          <Select
            id={`${filterId}-outlet`}
            value={outletId}
            onValueChange={setOutletId}
            options={[
              { value: '', label: t('admin.unknownBarcodes.allOutlets') },
              ...outlets.map((o) => ({ value: o.id, label: `${o.code} — ${o.name}` })),
            ]}
          />
        </Field>
      </div>

      {errorMsg && registerTarget === null ? (
        <p role="alert" className="text-body text-danger-ink">
          {errorMsg}
        </p>
      ) : null}

      <DataTable
        caption={t('admin.unknownBarcodes.title')}
        columns={columns}
        rows={rows}
        getRowKey={(r) => r.id}
        loading={isLoading}
        pageSize={rows.length > 0 ? rows.length : 50}
        emptyTitle={t('admin.unknownBarcodes.empty')}
        mobileTitle={(r) => <span className="font-mono text-ink">{r.barcode}</span>}
        mobileActions={status === 'OPEN' ? renderActions : undefined}
      />

      <Dialog
        open={registerTarget !== null}
        onOpenChange={(open) => {
          if (!open) closeRegister()
        }}
        title={t('admin.unknownBarcodes.registerTitle', {
          barcode: registerTarget?.barcode ?? '',
        })}
      >
        <div className="flex flex-col gap-4">
          <Field label={t('admin.unknownBarcodes.searchSku')} htmlFor={`${filterId}-sku-search`}>
            <Input
              id={`${filterId}-sku-search`}
              type="search"
              value={skuSearch}
              onChange={(e) => setSkuSearch(e.target.value)}
            />
          </Field>

          {loadingSkus ? (
            <p className="text-body text-ink-soft">{t('common.loading')}</p>
          ) : (
            <div className="max-h-64 divide-y divide-line overflow-y-auto rounded-sm border border-line">
              {filteredSkus.map((item) => {
                const selected = selectedSkuId === item.skuId
                return (
                  <button
                    key={item.skuId}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setSelectedSkuId(item.skuId)
                      setErrorMsg(null)
                    }}
                    className={`flex w-full items-center justify-between px-3 py-2 text-left text-body ${
                      selected ? 'bg-action-soft text-ink font-semibold' : 'bg-surface text-ink hover:bg-surface-sunken'
                    }`}
                  >
                    <span>
                      {item.productName} · <span className="font-mono">{item.skuCode}</span> · {item.uomCode}
                    </span>
                  </button>
                )
              })}
            </div>
          )}

          <p className="text-caption text-ink-soft">{t('admin.unknownBarcodes.registerHint')}</p>

          {errorMsg ? (
            <p role="alert" className="text-body text-danger-ink">
              {errorMsg}
            </p>
          ) : null}

          <div className="flex justify-end gap-3">
            <Button type="button" variant="secondary" onClick={closeRegister}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              disabled={!selectedSkuId || !registerTarget}
              loading={actionMutation.isPending}
              onClick={() => {
                if (!registerTarget || !selectedSkuId) return
                actionMutation.mutate({
                  data: { action: 'register', id: registerTarget.id, skuId: selectedSkuId },
                })
              }}
            >
              {t('admin.unknownBarcodes.registerConfirm')}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  )
}
