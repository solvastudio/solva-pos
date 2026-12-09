import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Button, Chip, SidePanel } from '~/components/ui'
import { getGrrFn, listSuppliersFn } from '~/functions/inventory/stock-read.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { formatBusinessDate, formatMoney, formatQtyText, toMoney, type LocaleId } from '~/lib/kernel'
import {
  formatOutletName,
  stockDocStatusChip,
  stockDocStatusLabel,
  useOutletOptions,
  useSkuOptions,
} from './stock-shared'

export interface GrrDetailPanelProps {
  grrId: string | null
  canViewCost: boolean
  onCopy?: (detail: NonNullable<Awaited<ReturnType<typeof getGrrFn>>>) => void
  onClose: () => void
}

function formatSigned(n: number, locale: LocaleId): string {
  const formatted = formatMoney(toMoney(n), locale)
  return n > 0 ? `+${formatted}` : formatted
}

export function GrrDetailPanel({ grrId, canViewCost, onCopy, onClose }: GrrDetailPanelProps) {
  const { t, i18n } = useTranslation()
  const locale: LocaleId = i18n.language === 'en-US' ? 'en-US' : 'id-ID'
  const translate = t as (k: string) => string
  const { slug } = useCurrentTenant()
  const outlets = useOutletOptions()
  const skus = useSkuOptions({ stockableOnly: true })
  const suppliersQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'suppliers', true],
    queryFn: () => listSuppliersFn({ data: { includeInactive: true } }),
  })

  const detailQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'grr', grrId],
    queryFn: () => getGrrFn({ data: { id: grrId! } }),
    enabled: grrId !== null,
  })

  const d = detailQuery.data
  const dash = t('common.dash')
  const fmt = (n: number) => formatMoney(toMoney(n), locale)
  const supplierName = d ? ((suppliersQuery.data ?? []).find((s) => s.id === d.supplierId)?.name ?? dash) : dash
  const skuLabel = (skuId: string) => {
    const sku = skus.find((s) => s.skuId === skuId)
    return sku ? `${sku.skuCode} — ${sku.productName}` : skuId
  }

  return (
    <SidePanel
      open={grrId !== null}
      onOpenChange={(open) => !open && onClose()}
      title={d ? t('admin.stock.grr.detailTitle', { docNo: d.docNo }) : t('common.loading')}
      description={d ? formatOutletName(outlets, d.outletId, t('admin.stock.otherOutlet')) : undefined}
      footer={
        onCopy && d?.status === 'CANCELED' ? (
          <div className="flex justify-end">
            <Button variant="secondary" size="md" onClick={() => onCopy(d)}>
              {t('admin.stock.copy.button')}
            </Button>
          </div>
        ) : undefined
      }
    >
      {d ? (
        <div className="flex flex-col gap-4 text-body-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Chip status={stockDocStatusChip(d.status)} label={stockDocStatusLabel(translate, d.status)} size="sm" />
            {d.cancelReason ? (
              <span className="text-body-sm text-ink-soft">
                {t('admin.stock.cancel.reasonShown', { reason: d.cancelReason })}
              </span>
            ) : null}
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-control border border-line p-3">
            <div>
              <dt className="text-caption text-ink-soft">{t('admin.stock.colDocNo')}</dt>
              <dd className="font-mono">{d.docNo}</dd>
            </div>
            <div>
              <dt className="text-caption text-ink-soft">{t('admin.stock.colDate')}</dt>
              <dd>{formatBusinessDate(d.businessDate, locale)}</dd>
            </div>
            <div>
              <dt className="text-caption text-ink-soft">{t('admin.stock.gra.grRef')}</dt>
              <dd className="font-mono">{d.grDocNo}</dd>
            </div>
            <div>
              <dt className="text-caption text-ink-soft">{t('admin.stock.gr.supplier')}</dt>
              <dd>{supplierName}</dd>
            </div>
            <div>
              <dt className="text-caption text-ink-soft">{t('admin.stock.gr.isPkp')}</dt>
              <dd>{d.isPkp ? t('admin.settings.legalEntity.pkpYes') : t('admin.settings.legalEntity.pkpNo')}</dd>
            </div>
            <div>
              <dt className="text-caption text-ink-soft">{t('admin.stock.grr.ppnAmount')}</dt>
              <dd className="font-mono tabular-nums">{fmt(d.ppnAmount)}</dd>
            </div>
            <div className="col-span-2">
              <dt className="text-caption text-ink-soft">{t('admin.stock.gr.note')}</dt>
              <dd>{d.note ?? dash}</dd>
            </div>
          </dl>

          <div className="overflow-x-auto rounded-control border border-line">
            <table className="w-full text-left text-body-sm">
              <thead className="border-b border-line bg-surface-sunken text-caption text-ink-soft">
                <tr>
                  <th className="p-2">{t('admin.stock.colItem')}</th>
                  <th className="p-2 text-right">{t('admin.stock.grr.colQty')}</th>
                  <th className="p-2 text-right">{t('admin.stock.grr.colPpn')}</th>
                  {canViewCost ? (
                    <>
                      <th className="p-2 text-right">{t('admin.stock.grr.colCost')}</th>
                      <th className="p-2 text-right">{t('admin.stock.gra.toStock')}</th>
                      <th className="p-2 text-right">{t('admin.stock.gra.toCogs')}</th>
                    </>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {d.lines.map((l) => (
                  <tr key={l.id} className="border-b border-line last:border-b-0">
                    <td className="p-2">{skuLabel(l.skuId)}</td>
                    <td className="p-2 text-right font-mono tabular-nums">{formatQtyText(l.qty, locale)}</td>
                    <td className="p-2 text-right font-mono tabular-nums">{fmt(l.ppnAlloc)}</td>
                    {canViewCost ? (
                      <>
                        <td className="p-2 text-right font-mono tabular-nums">
                          {l.costValue !== null ? fmt(l.costValue) : dash}
                        </td>
                        <td className="p-2 text-right font-mono tabular-nums">
                          {l.stockValueDelta !== null ? formatSigned(l.stockValueDelta, locale) : dash}
                        </td>
                        <td className="p-2 text-right font-mono tabular-nums">
                          {l.cogsDelta !== null ? formatSigned(l.cogsDelta, locale) : dash}
                        </td>
                      </>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </SidePanel>
  )
}
