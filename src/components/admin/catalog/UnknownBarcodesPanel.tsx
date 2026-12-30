import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { outletOptionLabel } from '~/components/admin/outlet-option-label'
import { BusyRegion } from '~/components/admin/BusyRegion'
import { useKeepPreviousQuery } from '~/hooks/use-keep-previous-query'
import { useLang } from '~/hooks/use-lang'
import { useTranslate } from '~/hooks/use-translate'
import { formatBrowserDateTime } from '~/components/admin/audit/audit-time'
import {
  Button,
  DataTable,
  Dialog,
  Field,
  Select,
  useToast,
  type DataTableColumn,
} from '~/components/ui'
import { SkuPickButton } from '~/components/admin/SkuPickButton'
import { SkuPickerDialog } from '~/components/admin/SkuPickerDialog'
import { listUnknownBarcodesFn } from '~/functions/catalog/catalog-read.fn'
import { unknownBarcodeActionFn } from '~/functions/catalog/catalog-write.fn'
import { searchIngredientOptionsFn } from '~/functions/catalog/recipe.fn'
import { useIsClient } from '~/hooks/use-is-client'
import { UNKNOWN_BARCODE_STATUS, type UnknownBarcodeStatus } from '~/lib/contracts'
import type { SkuPickerOption, UnknownBarcodeActionInput, UnknownBarcodeView } from '~/modules/catalog/shared'
import { outletOptionsQueryOptions } from '~/queries/identity.queries'
import { qk } from '~/queries/keys'

export interface UnknownBarcodesPanelProps {
  tenantSlug: string
}

export function UnknownBarcodesPanel({ tenantSlug }: UnknownBarcodesPanelProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()
  const isClient = useIsClient()
  const { locale } = useLang()
  const filterId = useId()
  const translate = useTranslate()

  const [status, setStatus] = useState<UnknownBarcodeStatus>('OPEN')
  const [outletId, setOutletId] = useState('')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [registerTarget, setRegisterTarget] = useState<UnknownBarcodeView | null>(null)
  const [selectedSku, setSelectedSku] = useState<SkuPickerOption | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)

  const filter = { status, ...(outletId ? { outletId } : {}) }
  const { query: list, busy } = useKeepPreviousQuery({
    queryKey: qk.unknownBarcodes(tenantSlug, filter),
    queryFn: () => listUnknownBarcodesFn({ data: filter }),
  })
  const rows = list.data ?? []
  const { data: outlets = [] } = useQuery(outletOptionsQueryOptions(tenantSlug))

  const outletCodeById = useMemo(
    () => new Map(outlets.map((o) => [o.id, o.code] as const)),
    [outlets],
  )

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
        setSelectedSku(null)
        toast.show({ tone: 'success', message: t('admin.unknownBarcodes.registered') })
      }
    },
    onError: (err) => setErrorMsg(err.message),
  })

  function openRegister(row: UnknownBarcodeView) {
    setErrorMsg(null)
    setSelectedSku(null)
    setRegisterTarget(row)
  }

  function closeRegister() {
    setRegisterTarget(null)
    setSelectedSku(null)
  }

  function renderActions(row: UnknownBarcodeView) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" disabled={busy} onClick={() => openRegister(row)}>
          {t('admin.unknownBarcodes.register')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={busy || actionMutation.isPending}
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
              ...outlets.map((o) => ({
                value: o.id,
                label: outletOptionLabel(t, `${o.code} — ${o.name}`, o.isActive),
              })),
            ]}
          />
        </Field>
      </div>

      {errorMsg && registerTarget === null ? (
        <p role="alert" className="text-body text-danger-ink">
          {errorMsg}
        </p>
      ) : null}

      <BusyRegion busy={busy}>
        <DataTable
          caption={t('admin.unknownBarcodes.title')}
          columns={columns}
          rows={rows}
          getRowKey={(r) => r.id}
          loading={list.isLoading}
          pageSize={rows.length > 0 ? rows.length : 50}
          emptyTitle={t('admin.unknownBarcodes.empty')}
          mobileTitle={(r) => <span className="font-mono text-ink">{r.barcode}</span>}
          mobileActions={status === 'OPEN' ? renderActions : undefined}
        />
      </BusyRegion>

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
          <Field label={t('admin.unknownBarcodes.skuLabel')} htmlFor={`${filterId}-sku`}>
            <SkuPickButton
              id={`${filterId}-sku`}
              ariaLabel={t('admin.unknownBarcodes.skuLabel')}
              label={
                selectedSku
                  ? `${selectedSku.productName}${selectedSku.variantLabel ? ` (${selectedSku.variantLabel})` : ''} · ${selectedSku.skuCode} · ${selectedSku.baseUomCode}`
                  : null
              }
              placeholder={t('admin.skuPicker.pickItem')}
              onClick={() => setPickerOpen(true)}
            />
          </Field>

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
              disabled={!selectedSku || !registerTarget}
              loading={actionMutation.isPending}
              onClick={() => {
                if (!registerTarget || !selectedSku) return
                actionMutation.mutate({
                  data: { action: 'register', id: registerTarget.id, skuId: selectedSku.skuId },
                })
              }}
            >
              {t('admin.unknownBarcodes.registerConfirm')}
            </Button>
          </div>
        </div>
      </Dialog>

      <SkuPickerDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        title={t('admin.unknownBarcodes.pickTitle')}
        mode="single"
        queryKey={qk.ingredientSearch(tenantSlug)}
        fetchPage={({ search, offset }) => searchIngredientOptionsFn({ data: { search, offset } })}
        onConfirm={(picked) => {
          const sku = picked[0]
          if (!sku) return
          setSelectedSku(sku)
          setErrorMsg(null)
        }}
      />
    </div>
  )
}
