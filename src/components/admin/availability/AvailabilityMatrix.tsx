import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type Dispatch, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { ShowInactiveOutlets, useVisibleOutlets } from '~/components/admin/inactive-outlets'
import { Button, EmptyState, StickyFooter, Store, useToast } from '~/components/ui'
import { saveAvailabilityFn } from '~/functions/catalog/catalog-write.fn'
import type { AvailabilityMatrixResult, AvailabilityStatus } from '~/modules/catalog/shared'
import { qk } from '~/queries/keys'
import {
  AvailabilityProductRows,
  BulkActionBar,
  ImpactDialog,
  MobileAvailability,
  type Drafts,
  type ImpactPending,
  type MatrixRow,
} from './availability-matrix-parts'

export interface AvailabilityMatrixProps {
  tenantSlug: string
  data: AvailabilityMatrixResult
}

function toggleInSet(setState: Dispatch<SetStateAction<Set<string>>>, id: string, on: boolean) {
  setState((prev) => {
    const next = new Set(prev)
    if (on) next.add(id)
    else next.delete(id)
    return next
  })
}

export function AvailabilityMatrix({ tenantSlug, data }: AvailabilityMatrixProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()

  const [selectedProducts, setSelectedProducts] = useState<Set<string>>(new Set())
  const [expandedProducts, setExpandedProducts] = useState<Set<string>>(new Set())
  const [prodDrafts, setProdDrafts] = useState<Record<string, AvailabilityStatus>>({})
  const [skuDrafts, setSkuDrafts] = useState<Record<string, AvailabilityStatus>>({})
  const [clearDrafts, setClearDrafts] = useState<Set<string>>(new Set())
  const [impactPending, setImpactPending] = useState<ImpactPending | null>(null)
  const [mobileProductId, setMobileProductId] = useState(data.rows[0]?.productId ?? '')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const allowedSet = data.scopedOutletIds === null ? null : new Set(data.scopedOutletIds)
  const shown = useVisibleOutlets(data.outlets)
  const editableOutlets = shown.visible.filter((o) => allowedSet === null || allowedSet.has(o.id))

  const drafts: Drafts = { prod: prodDrafts, sku: skuDrafts, clear: clearDrafts }
  const dirtyCount = Object.keys(prodDrafts).length + Object.keys(skuDrafts).length + clearDrafts.size

  const saveMut = useMutation({
    retry: 0,
    mutationFn: async () => {
      const outletUpdates: Array<{
        outletId: string
        productId: string
        skuId?: string | null
        status: AvailabilityStatus
      }> = []
      for (const [key, status] of Object.entries(prodDrafts)) {
        const [productId, outletId] = key.split(':')
        outletUpdates.push({ outletId: outletId!, productId: productId!, skuId: null, status })
      }
      for (const [key, status] of Object.entries(skuDrafts)) {
        const [productId, outletId, skuId] = key.split(':')
        outletUpdates.push({ outletId: outletId!, productId: productId!, skuId: skuId!, status })
      }
      const clearOverrides = Array.from(clearDrafts).map((k) => {
        const [productId, outletId, skuId] = k.split(':')
        return { outletId: outletId!, productId: productId!, skuId: skuId! }
      })
      return saveAvailabilityFn({ data: { outletUpdates, clearOverrides } })
    },
    onSuccess: (res) => {
      if (!res.ok) {
        setErrorMsg(t(res.errorKey as never))
        return
      }
      setErrorMsg(null)
      setProdDrafts({})
      setSkuDrafts({})
      setClearDrafts(new Set())
      setSelectedProducts(new Set())
      queryClient.invalidateQueries({ queryKey: qk.availabilityMatrix(tenantSlug) })
      toast.show({ tone: 'success', message: t('admin.availability.saved') })
    },
    onError: (err) => setErrorMsg(err.message),
  })

  function stageProductStatus(
    productId: string,
    outletId: string,
    status: AvailabilityStatus,
  ) {
    setProdDrafts((prev) => ({ ...prev, [`${productId}:${outletId}`]: status }))
  }

  /** A SKU override replaces any pending "clear override" of the same cell. */
  function stageSkuOverride(clearKey: string, status: AvailabilityStatus) {
    setClearDrafts((prev) => {
      const next = new Set(prev)
      next.delete(clearKey)
      return next
    })
    setSkuDrafts((prev) => ({ ...prev, [clearKey]: status }))
  }

  /** Marking a product unavailable asks for confirmation first; marking it available is staged at once. */
  function requestProductStatus(row: MatrixRow, outlet: { id: string; name: string }, next: AvailabilityStatus) {
    if (next === 'AVAILABLE') {
      stageProductStatus(row.productId, outlet.id, 'AVAILABLE')
      return
    }
    setImpactPending({
      productName: row.productName,
      outletName: outlet.name,
      onConfirm: () => {
        stageProductStatus(row.productId, outlet.id, 'UNAVAILABLE')
        setImpactPending(null)
      },
    })
  }

  function applyBulkStatus(status: AvailabilityStatus) {
    if (selectedProducts.size === 0 || editableOutlets.length === 0) return
    const applyFn = () => {
      const next = { ...prodDrafts }
      for (const pid of selectedProducts) {
        for (const o of editableOutlets) {
          next[`${pid}:${o.id}`] = status
        }
      }
      setProdDrafts(next)
    }

    if (status === 'UNAVAILABLE') {
      setImpactPending({
        productName: `${selectedProducts.size}`,
        outletName: `${editableOutlets.length}`,
        onConfirm: () => {
          applyFn()
          setImpactPending(null)
        },
      })
    } else {
      applyFn()
    }
  }

  function applyBulkClearOverrides() {
    if (selectedProducts.size === 0) return
    const nextClear = new Set(clearDrafts)
    for (const row of data.rows) {
      if (!selectedProducts.has(row.productId)) continue
      for (const o of editableOutlets) {
        for (const s of row.skus) {
          if (row.skuOverrides[`${o.id}:${s.id}`]) {
            nextClear.add(`${row.productId}:${o.id}:${s.id}`)
          }
        }
      }
    }
    setClearDrafts(nextClear)
  }

  if (data.rows.length === 0) {
    return (
      <EmptyState
        icon={<Store className="size-10" />}
        title={t('admin.availability.emptyTitle')}
        description={t('admin.availability.emptyDesc')}
      />
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {selectedProducts.size > 0 ? (
        <BulkActionBar onBulkStatus={applyBulkStatus} onClearOverrides={applyBulkClearOverrides} />
      ) : null}

      {errorMsg ? (
        <p role="alert" className="text-body text-danger-ink">
          {errorMsg}
        </p>
      ) : null}

      <ShowInactiveOutlets state={shown} />

      <MobileAvailability
        rows={data.rows}
        outlets={shown.visible}
        allowedSet={allowedSet}
        drafts={drafts}
        productId={mobileProductId}
        onProductChange={setMobileProductId}
        onStage={stageProductStatus}
      />

      {/* Desktop matrix */}
      <div className="hidden max-h-[70vh] overflow-auto rounded-card border border-line bg-surface shadow-card md:block">
        <table className="w-full text-left text-body">
          <thead className="bg-surface-subtle text-label-sm font-semibold text-ink-soft">
            <tr>
              <th className="sticky top-0 left-0 z-20 w-12 min-w-12 max-w-12 bg-surface-subtle px-3 py-3 text-center shadow-[inset_0_-1px_0_var(--color-line)]">
                <span className="sr-only">
                  {t('admin.availability.colSelect')}
                </span>
              </th>
              <th className="sticky top-0 left-12 z-20 min-w-44 max-w-64 bg-surface-subtle px-4 py-3 shadow-[inset_-1px_-1px_0_var(--color-line)]">
                {t('admin.catalog.colName')}
              </th>
              {shown.visible.map((o) => (
                <th
                  key={o.id}
                  className="sticky top-0 z-sticky bg-surface-subtle px-4 py-3 whitespace-nowrap shadow-[inset_0_-1px_0_var(--color-line)]"
                >
                  {o.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data.rows.map((r) => (
              <AvailabilityProductRows
                key={r.productId}
                row={r}
                outlets={shown.visible}
                allowedSet={allowedSet}
                drafts={drafts}
                selected={selectedProducts.has(r.productId)}
                expanded={expandedProducts.has(r.productId)}
                onSelectChange={(checked) => toggleInSet(setSelectedProducts, r.productId, checked)}
                onToggleExpanded={() => toggleInSet(setExpandedProducts, r.productId, !expandedProducts.has(r.productId))}
                onProductToggle={(o, next) => requestProductStatus(r, o, next)}
                onSkuToggle={(s, outletId, next) => stageSkuOverride(`${r.productId}:${outletId}:${s.id}`, next)}
              />
            ))}
          </tbody>
        </table>
      </div>

      {dirtyCount > 0 ? (
        <StickyFooter
          message={t('admin.availability.dirtySummary', { count: dirtyCount })}
          actions={
            <>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setProdDrafts({})
                  setSkuDrafts({})
                  setClearDrafts(new Set())
                }}
              >
                {t('common.cancel')}
              </Button>
              <Button type="button" loading={saveMut.isPending} onClick={() => saveMut.mutate()}>
                {t('admin.availability.saveAll')}
              </Button>
            </>
          }
        />
      ) : null}

      <ImpactDialog pending={impactPending} onClose={() => setImpactPending(null)} />
    </div>
  )
}
