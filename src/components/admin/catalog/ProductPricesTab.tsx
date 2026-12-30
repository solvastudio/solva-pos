import { useTranslation } from 'react-i18next'
import { ShowInactiveOutlets, useVisibleOutlets } from '~/components/admin/inactive-outlets'
import { PriceGridTable, PriceSaveFooter, usePriceDrafts, type PriceGridRow } from '~/components/admin/prices/price-grid'
import { TriangleAlert } from '~/components/ui'
import { useReportDirty } from '~/hooks/use-report-dirty'
import type { AdminProductDetail, UomView } from '~/modules/catalog/shared'
import { qk } from '~/queries/keys'

export interface ProductPricesTabProps {
  tenantSlug: string
  detail: AdminProductDetail
  uoms: readonly UomView[]
  canEditDefault: boolean
  scopedOutletIds: readonly string[] | null
  onDirtyChange?: (dirty: boolean) => void
}

export function ProductPricesTab({
  tenantSlug,
  detail,
  uoms,
  canEditDefault,
  scopedOutletIds,
  onDirtyChange,
}: ProductPricesTabProps) {
  const { t } = useTranslation()
  const prices = usePriceDrafts(qk.productDetail(tenantSlug, detail.product.id))
  const shown = useVisibleOutlets(detail.outlets)
  useReportDirty(Object.keys(prices.drafts).length > 0, onDirtyChange)

  const uomById = new Map(uoms.map((u) => [u.id, u]))
  const currentMap = new Map<string, number>()
  for (const p of detail.prices) {
    currentMap.set(`${p.skuId}:${p.uomId}:${p.outletId ?? 'DEFAULT'}`, p.price)
  }

  const rows: PriceGridRow[] = []
  for (const s of detail.skus) {
    const label = s.variantLabel ? `${s.skuCode} (${s.variantLabel})` : s.skuCode
    for (const su of detail.skuUoms.filter((u) => u.skuId === s.id)) {
      rows.push({
        skuId: s.id,
        uomId: su.uomId,
        uomCode: uomById.get(su.uomId)?.code ?? su.uomId,
        item: <span className="font-medium text-ink">{label}</span>,
        ariaName: label,
        defaultPrice: currentMap.get(`${s.id}:${su.uomId}:DEFAULT`) ?? null,
        outletPrices: Object.fromEntries(
          detail.outlets.map((o) => [o.id, currentMap.get(`${s.id}:${su.uomId}:${o.id}`)]),
        ),
        isOpenPrice: detail.product.isOpenPrice,
      })
    }
  }

  const allowedSet = scopedOutletIds === null ? null : new Set(scopedOutletIds)

  return (
    <div className="flex flex-col gap-4">
      {detail.product.productType === 'RETAIL' && !detail.product.isSellable ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-sm border border-warning-line bg-warning-soft p-3 text-body-sm text-warning-ink"
        >
          <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
          <span>{t('admin.catalog.notSellableBanner')}</span>
        </div>
      ) : null}

      <p className="text-body text-ink-soft">{t('admin.prices.auditNote')}</p>

      {prices.errorMsg ? (
        <p role="alert" className="text-body text-danger-ink">
          {prices.errorMsg}
        </p>
      ) : null}

      <ShowInactiveOutlets state={shown} />

      <PriceGridTable
        rows={rows}
        outlets={shown.visible}
        prices={prices}
        canEditDefault={canEditDefault}
        canEditOutlet={(outletId) => allowedSet === null || allowedSet.has(outletId)}
        className="overflow-x-auto rounded-md border border-line bg-surface"
      />

      <PriceSaveFooter prices={prices} />
    </div>
  )
}
