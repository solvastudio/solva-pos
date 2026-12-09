import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Button, Chip, SidePanel } from '~/components/ui'
import { getAdjFn } from '~/functions/inventory/stock-read.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { formatBusinessDate, formatMoney, formatQtyText, toMoney, type LocaleId } from '~/lib/kernel'
import {
  formatOutletName,
  stockDocStatusChip,
  stockDocStatusLabel,
  useOutletOptions,
  useSkuOptions,
} from './stock-shared'

export interface AdjDetailPanelProps {
  adjId: string | null
  canViewCost: boolean
  onCopy?: (detail: NonNullable<Awaited<ReturnType<typeof getAdjFn>>>) => void
  onClose: () => void
}

function formatSigned(n: number, locale: LocaleId): string {
  const formatted = formatMoney(toMoney(n), locale)
  return n > 0 ? `+${formatted}` : formatted
}

export function AdjDetailPanel({ adjId, canViewCost, onCopy, onClose }: AdjDetailPanelProps) {
  const { t, i18n } = useTranslation()
  const locale: LocaleId = i18n.language === 'en-US' ? 'en-US' : 'id-ID'
  const translate = t as (k: string) => string
  const { slug } = useCurrentTenant()
  const outlets = useOutletOptions()
  const skus = useSkuOptions()

  const detailQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'adj', adjId],
    queryFn: () => getAdjFn({ data: { id: adjId! } }),
    enabled: adjId !== null,
  })

  const d = detailQuery.data
  const dash = t('common.dash')
  const skuLabel = (skuId: string) => {
    const sku = skus.find((s) => s.skuId === skuId)
    return sku ? `${sku.skuCode} — ${sku.productName}` : skuId
  }

  return (
    <SidePanel
      open={adjId !== null}
      onOpenChange={(open) => !open && onClose()}
      title={d ? t('admin.stock.adj.detailTitle', { docNo: d.docNo }) : t('common.loading')}
      description={d ? formatOutletName(outlets, d.outletId, t('admin.stock.otherOutlet')) : undefined}
      footer={
        onCopy && d && (d.status === 'POSTED' || d.status === 'CANCELED') ? (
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
              <dt className="text-caption text-ink-soft">{t('admin.stock.adj.reasonLabel')}</dt>
              <dd>{t(`admin.stock.adj.reason.${d.reason}`)}</dd>
            </div>
            <div>
              <dt className="text-caption text-ink-soft">{t('admin.stock.gr.note')}</dt>
              <dd>{d.note ?? dash}</dd>
            </div>
          </dl>

          <div className="overflow-x-auto rounded-control border border-line">
            <table className="w-full text-left text-body-sm">
              <thead className="border-b border-line bg-surface-sunken text-caption text-ink-soft">
                <tr>
                  <th className="p-2">{t('admin.stock.colItem')}</th>
                  <th className="p-2 text-right">{t('admin.stock.gr.colQty')}</th>
                  <th className="p-2">{t('admin.stock.adj.colDirection')}</th>
                  {canViewCost ? <th className="p-2 text-right">{t('admin.stock.adj.colValue')}</th> : null}
                </tr>
              </thead>
              <tbody>
                {d.lines.map((l) => (
                  <tr key={l.id} className="border-b border-line last:border-b-0">
                    <td className="p-2">{skuLabel(l.skuId)}</td>
                    <td className="p-2 text-right font-mono tabular-nums">{`${formatQtyText(l.qty, locale)} ${l.uomCode}`}</td>
                    <td className="p-2">
                      {l.direction === 'IN' ? t('admin.stock.adj.dirIn') : t('admin.stock.adj.dirOut')}
                    </td>
                    {canViewCost ? (
                      <td className="p-2 text-right font-mono tabular-nums">
                        {l.valueDelta !== null ? formatSigned(l.valueDelta, locale) : dash}
                      </td>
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
