import { Fragment, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { SearchMatchHint } from '~/components/admin/catalog/SearchMatchHint'
import {
  Ban,
  Button,
  Check,
  Checkbox,
  CircleAlert,
  Dialog,
  Field,
  Lock,
  Select,
  Switch,
} from '~/components/ui'
import { effectiveAvailability, type AvailabilityMatrixResult, type AvailabilityStatus } from '~/modules/catalog/shared'

type MatrixOutlet = AvailabilityMatrixResult['outlets'][number]

export type MatrixRow = AvailabilityMatrixResult['rows'][number]
export type MatrixSku = MatrixRow['skus'][number]

export interface Drafts {
  readonly prod: Readonly<Record<string, AvailabilityStatus>>
  readonly sku: Readonly<Record<string, AvailabilityStatus>>
  readonly clear: ReadonlySet<string>
}

export function draftProductStatus(r: MatrixRow, outletId: string, d: Drafts): AvailabilityStatus {
  return d.prod[`${r.productId}:${outletId}`] ?? r.productStatuses[outletId] ?? 'AVAILABLE'
}

/** Effective availability of one SKU at one outlet with unsaved drafts applied (BR-CAT availability rules). */
export function draftSkuAvailable(r: MatrixRow, s: MatrixSku, outletId: string, d: Drafts): boolean {
  const clearKey = `${r.productId}:${outletId}:${s.id}`
  const ov = d.clear.has(clearKey) ? undefined : (d.sku[clearKey] ?? r.skuOverrides[`${outletId}:${s.id}`])
  return effectiveAvailability({
    productActive: r.isActive,
    skuActive: s.isActive,
    productRow: { productId: r.productId, skuId: null, status: draftProductStatus(r, outletId, d) },
    skuOverride: ov ? { productId: r.productId, skuId: s.id, status: ov } : undefined,
  })
}

function ProductOutletCell({
  row,
  outlet,
  editable,
  drafts,
  onToggle,
}: {
  row: MatrixRow
  outlet: MatrixOutlet
  editable: boolean
  drafts: Drafts
  onToggle: (next: AvailabilityStatus) => void
}) {
  const { t } = useTranslation()
  const prodStatus = draftProductStatus(row, outlet.id, drafts)
  const availSkus = row.skus.filter((s) => draftSkuAvailable(row, s, outlet.id, drafts)).length
  const totalSkus = row.skus.length
  const allAvail = availSkus === totalSkus && totalSkus > 0
  const allUnavail = availSkus === 0
  return (
    <td className="px-4 py-3">
      <button
        type="button"
        disabled={!editable}
        aria-label={editable ? `${row.productName} ${outlet.name}` : t('admin.availability.lockedOutletLabel')}
        onClick={() => onToggle(prodStatus === 'AVAILABLE' ? 'UNAVAILABLE' : 'AVAILABLE')}
        className="inline-flex min-h-control-md items-center gap-2 whitespace-nowrap rounded-control border border-line bg-surface px-3 py-1 text-body transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:text-ink-disabled"
      >
        {!editable ? (
          <Lock className="size-4 text-ink-disabled" />
        ) : allAvail ? (
          <Check className="size-4 text-success-ink" />
        ) : allUnavail ? (
          <Ban className="size-4 text-danger-ink" />
        ) : (
          <CircleAlert className="size-4 text-warning-ink" />
        )}
        <span>
          {allAvail
            ? t('admin.availability.statusAvailable')
            : allUnavail
              ? t('admin.availability.statusUnavailable')
              : t('admin.availability.statusPartial', { available: availSkus, total: totalSkus })}
        </span>
      </button>
    </td>
  )
}

function SkuOutletCell({ available, editable, onToggle }: { available: boolean; editable: boolean; onToggle: () => void }) {
  const { t } = useTranslation()
  return (
    <td className="px-4 py-2">
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" variant="secondary" disabled={!editable} onClick={onToggle}>
          {available ? <Check className="size-3.5" /> : <Ban className="size-3.5" />}
          {available ? t('admin.availability.statusAvailable') : t('admin.availability.statusUnavailable')}
        </Button>
      </div>
    </td>
  )
}

/** Pending "mark unavailable" confirmation shown before the change is staged. */
export interface ImpactPending {
  productName: string
  outletName: string
  onConfirm: () => void
}

/** Bulk actions shown while products are selected. */
export function BulkActionBar({
  onBulkStatus,
  onClearOverrides,
}: {
  onBulkStatus: (status: AvailabilityStatus) => void
  onClearOverrides: () => void
}) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-sm border border-line bg-surface-sunken p-3">
      <Button type="button" size="sm" onClick={() => onBulkStatus('AVAILABLE')}>
        <Check className="size-4" />
        {t('admin.availability.bulkAvailable')}
      </Button>
      <Button type="button" size="sm" variant="danger" onClick={() => onBulkStatus('UNAVAILABLE')}>
        <Ban className="size-4" />
        {t('admin.availability.bulkUnavailable')}
      </Button>
      <Button type="button" size="sm" variant="secondary" onClick={onClearOverrides}>
        {t('admin.availability.bulkClearOverrides')}
      </Button>
    </div>
  )
}

/** Mobile view: pick one product, then toggle its outlets. */
export function MobileAvailability({
  rows,
  outlets,
  allowedSet,
  drafts,
  productId,
  onProductChange,
  onStage,
}: {
  rows: readonly MatrixRow[]
  outlets: readonly MatrixOutlet[]
  allowedSet: ReadonlySet<string> | null
  drafts: Drafts
  productId: string
  onProductChange: (productId: string) => void
  onStage: (productId: string, outletId: string, status: AvailabilityStatus) => void
}) {
  const { t } = useTranslation()
  const idPrefix = useId()
  const row = rows.find((r) => r.productId === productId) ?? rows[0]!
  return (
    <div className="flex flex-col gap-3 md:hidden">
      <Field label={t('admin.availability.mobileProductLabel')} htmlFor={`${idPrefix}-mobile-product`}>
        <Select
          id={`${idPrefix}-mobile-product`}
          value={row.productId}
          onValueChange={onProductChange}
          options={rows.map((r) => ({ value: r.productId, label: r.productName }))}
        />
      </Field>
      <div className="divide-y divide-line rounded-md border border-line bg-surface">
        {outlets.map((o) => {
          const editable = allowedSet === null || allowedSet.has(o.id)
          const status = draftProductStatus(row, o.id, drafts)
          return (
            <div key={o.id} className="flex items-center justify-between gap-3 p-3">
              <span className="font-medium text-ink">{o.name}</span>
              {editable ? (
                <Switch
                  label={
                    status === 'AVAILABLE'
                      ? t('admin.availability.statusAvailable')
                      : t('admin.availability.statusUnavailable')
                  }
                  checked={status === 'AVAILABLE'}
                  onCheckedChange={(checked) => onStage(row.productId, o.id, checked ? 'AVAILABLE' : 'UNAVAILABLE')}
                />
              ) : (
                <span className="inline-flex items-center gap-1 text-caption text-ink-disabled">
                  <Lock className="size-4" />
                  {t('admin.availability.lockedOutletLabel')}
                </span>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** One product row of the desktop matrix, plus its SKU rows when expanded. */
export function AvailabilityProductRows({
  row: r,
  outlets,
  allowedSet,
  drafts,
  selected,
  expanded,
  onSelectChange,
  onToggleExpanded,
  onProductToggle,
  onSkuToggle,
}: {
  row: MatrixRow
  outlets: readonly MatrixOutlet[]
  allowedSet: ReadonlySet<string> | null
  drafts: Drafts
  selected: boolean
  expanded: boolean
  onSelectChange: (checked: boolean) => void
  onToggleExpanded: () => void
  onProductToggle: (outlet: MatrixOutlet, next: AvailabilityStatus) => void
  onSkuToggle: (sku: MatrixSku, outletId: string, next: AvailabilityStatus) => void
}) {
  const { t } = useTranslation()
  return (
    <Fragment>
      <tr className="group hover:bg-surface-hover">
        <td className="sticky left-0 z-sticky w-12 min-w-12 max-w-12 bg-surface px-3 py-3 text-center transition-colors group-hover:bg-surface-hover">
          <Checkbox label={r.productName} hideLabel checked={selected} onCheckedChange={onSelectChange} />
        </td>
        <td className="sticky left-12 z-sticky min-w-44 max-w-64 bg-surface px-4 py-3 transition-colors group-hover:bg-surface-hover shadow-[inset_-1px_0_0_var(--color-line)]">
          <div className="flex flex-col gap-1">
            <span className="font-medium text-ink">{r.productName}</span>
            <span className="font-mono text-caption text-ink-soft">{r.productCode}</span>
            <SearchMatchHint match={r.matched} productCode={r.productCode} />
            {r.skus.length > 1 ? (
              <button
                type="button"
                onClick={onToggleExpanded}
                className="w-fit text-caption font-medium text-action hover:underline"
              >
                {expanded
                  ? t('admin.availability.collapseSkus')
                  : t('admin.availability.expandSkus', { count: r.skus.length })}
              </button>
            ) : null}
          </div>
        </td>
        {outlets.map((o) => (
          <ProductOutletCell
            key={o.id}
            row={r}
            outlet={o}
            editable={allowedSet === null || allowedSet.has(o.id)}
            drafts={drafts}
            onToggle={(next) => onProductToggle(o, next)}
          />
        ))}
      </tr>

      {expanded
        ? r.skus.map((s) => (
            <tr key={`${r.productId}-${s.id}`} className="bg-surface-sunken">
              <td className="sticky left-0 z-sticky w-12 min-w-12 max-w-12 bg-surface-sunken" />
              <td className="sticky left-12 z-sticky min-w-44 max-w-64 bg-surface-sunken px-6 py-2 text-caption text-ink-soft shadow-[inset_-1px_0_0_var(--color-line)]">
                {s.variantLabel ? `${s.skuCode} — ${s.variantLabel}` : s.skuCode}
              </td>
              {outlets.map((o) => {
                const available = draftSkuAvailable(r, s, o.id, drafts)
                return (
                  <SkuOutletCell
                    key={o.id}
                    available={available}
                    editable={allowedSet === null || allowedSet.has(o.id)}
                    onToggle={() => onSkuToggle(s, o.id, available ? 'UNAVAILABLE' : 'AVAILABLE')}
                  />
                )
              })}
            </tr>
          ))
        : null}
    </Fragment>
  )
}

/** Confirmation before products are marked unavailable. */
export function ImpactDialog({ pending, onClose }: { pending: ImpactPending | null; onClose: () => void }) {
  const { t } = useTranslation()
  return (
    <Dialog
      open={Boolean(pending)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t('admin.availability.impactTitle')}
    >
      <p className="text-body text-ink-soft">
        {pending
          ? t('admin.availability.impactDesc', { product: pending.productName, outlet: pending.outletName })
          : ''}
      </p>
      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="button" variant="danger" onClick={() => pending?.onConfirm()}>
          {t('admin.availability.impactConfirm')}
        </Button>
      </div>
    </Dialog>
  )
}
