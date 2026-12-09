import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { TenantPathLink } from '~/components/layout/TenantLink'
import { Chip } from '~/components/ui'
import { buttonVariants } from '~/components/ui/Button'
import { useCurrentBack } from '~/hooks/use-current-back'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useLang } from '~/hooks/use-lang'
import { stockDocEditPath, stockDocListPath, stockDocNewPath } from '~/lib/admin-nav/stock-docs'
import { formatBusinessDate, formatMoney, formatQtyText, toMoney, type LocaleId } from '~/lib/kernel'
import { grrDetailQueryOptions, stockSuppliersQueryOptions } from '~/queries/stock.queries'
import { StockDocPageHeader } from './StockDocPageHeader'
import {
  formatOutletName,
  formatSkuLabel,
  stockDocStatusChip,
  stockDocStatusLabel,
  useOutletOptions,
} from './stock-shared'

export interface GrrDetailViewProps {
  id: string
  canViewCost: boolean
  /** The validated `?back` value of the page. */
  back: string | undefined
}

function formatSigned(n: number, locale: LocaleId): string {
  const formatted = formatMoney(toMoney(n), locale)
  return n > 0 ? `+${formatted}` : formatted
}

export function GrrDetailView({ id, canViewCost, back }: GrrDetailViewProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const translate = t as (k: string) => string
  const { slug } = useCurrentTenant()
  const outlets = useOutletOptions()
  const currentBack = useCurrentBack()
  const suppliersQuery = useQuery(stockSuppliersQueryOptions(slug, true))
  const detailQuery = useQuery(grrDetailQueryOptions(slug, id))

  const d = detailQuery.data
  const dash = t('common.dash')
  const fmt = (n: number) => formatMoney(toMoney(n), locale)
  const supplierName = d ? ((suppliersQuery.data ?? []).find((s) => s.id === d.supplierId)?.name ?? dash) : dash

  const actions =
    d && d.status === 'CANCELED' ? (
      <TenantPathLink
        path={stockDocNewPath('purchase-returns')}
        search={{ copyFrom: d.id, back: currentBack }}
        className={buttonVariants({ variant: 'secondary', size: 'md' })}
      >
        {t('admin.stock.copy.button')}
      </TenantPathLink>
    ) : d && d.status === 'DRAFT' ? (
      <TenantPathLink
        path={stockDocEditPath('purchase-returns', d.id)}
        search={{ back }}
        className={buttonVariants({ variant: 'secondary', size: 'md' })}
      >
        {t('common.edit')}
      </TenantPathLink>
    ) : undefined

  return (
    <div className="flex flex-col gap-4">
      <StockDocPageHeader
        title={d ? t('admin.stock.grr.detailTitle', { docNo: d.docNo }) : t('common.loading')}
        description={d ? formatOutletName(outlets, d.outletId, t('admin.stock.otherOutlet')) : undefined}
        back={back}
        fallback={stockDocListPath('purchase-returns')}
        actions={actions}
      />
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
                    <td className="p-2">{formatSkuLabel(l)}</td>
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
    </div>
  )
}
