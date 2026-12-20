import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { TenantPathLink } from '~/components/layout/TenantLink'
import { buttonVariants } from '~/components/ui/Button'
import { useCurrentBack } from '~/hooks/use-current-back'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useLang } from '~/hooks/use-lang'
import {
  stockDocEditPath,
  stockDocListPath,
  stockDocNewPath,
} from '~/lib/admin-nav/stock-docs'
import { formatMoney, formatQtyText, toMoney } from '~/lib/kernel'
import { productionDetailQueryOptions } from '~/queries/stock.queries'
import { formatVariance, varianceText } from './production-form-state'
import { StockDocPageHeader } from './StockDocPageHeader'
import { StockDocSummary } from './StockDocSummary'
import { formatOutletName, formatSkuLabel, useOutletOptions } from './stock-shared'

export interface ProductionDetailViewProps {
  id: string
  back: string | undefined
  canViewCost: boolean
}

export function ProductionDetailView({ id, back, canViewCost }: ProductionDetailViewProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const { slug } = useCurrentTenant()
  const outlets = useOutletOptions()
  const currentBack = useCurrentBack()
  const { data: d } = useQuery(productionDetailQueryOptions(slug, id))
  const dash = t('common.dash')

  const actions =
    d && (d.status === 'POSTED' || d.status === 'CANCELED') ? (
      <TenantPathLink
        path={stockDocNewPath('production-orders')}
        search={{ copyFrom: d.id, back: currentBack }}
        className={buttonVariants({ variant: 'secondary', size: 'md' })}
      >
        {t('admin.stock.copy.button')}
      </TenantPathLink>
    ) : d && d.status === 'DRAFT' ? (
      <TenantPathLink
        path={stockDocEditPath('production-orders', d.id)}
        search={{ back }}
        className={buttonVariants({ variant: 'secondary', size: 'md' })}
      >
        {t('common.edit')}
      </TenantPathLink>
    ) : undefined

  const yieldDiff = d ? varianceText(d.stdYieldQty, d.outputQty) : null

  return (
    <div className="flex flex-col gap-4">
      <StockDocPageHeader
        title={d ? t('admin.stock.production.detailTitle', { docNo: d.docNo }) : t('common.loading')}
        description={d ? formatOutletName(outlets, d.outletId, t('admin.stock.otherOutlet')) : undefined}
        back={back}
        fallback={stockDocListPath('production-orders')}
        actions={actions}
      />
      {d ? (
        <div className="flex flex-col gap-4 text-body-sm">
          <StockDocSummary doc={d}>
            <div>
              <dt className="text-caption text-ink-soft">{t('admin.stock.production.outputLabel')}</dt>
              <dd>{formatSkuLabel({ skuCode: d.outputSkuCode, productName: d.outputName })}</dd>
            </div>
            <div>
              <dt className="text-caption text-ink-soft">{t('admin.stock.production.outputQtyLabel')}</dt>
              <dd className="font-mono tabular-nums">
                {`${formatQtyText(d.outputQty, locale)} ${d.baseUomCode}`}
                {yieldDiff !== null ? ` (${t('admin.stock.production.yieldVariance', { diff: formatVariance(yieldDiff, locale) })})` : ''}
              </dd>
            </div>
            {canViewCost && d.totalInputValue !== null ? (
              <div>
                <dt className="text-caption text-ink-soft">{t('admin.stock.production.totalValue')}</dt>
                <dd className="font-mono font-semibold tabular-nums">
                  {formatMoney(toMoney(d.totalInputValue), locale)}
                </dd>
              </div>
            ) : null}
            {canViewCost && d.unitCost !== null ? (
              <div>
                <dt className="text-caption text-ink-soft">{t('admin.stock.production.unitCost')}</dt>
                <dd className="font-mono font-semibold tabular-nums">
                  {formatMoney(toMoney(d.unitCost), locale)}
                </dd>
              </div>
            ) : null}
            <div>
              <dt className="text-caption text-ink-soft">{t('admin.stock.gr.note')}</dt>
              <dd>{d.note ?? dash}</dd>
            </div>
          </StockDocSummary>

          <div className="overflow-x-auto rounded-control border border-line">
            <table className="w-full text-left text-body-sm">
              <thead className="border-b border-line bg-surface-sunken text-caption text-ink-soft">
                <tr>
                  <th className="p-2">{t('admin.stock.production.colIngredient')}</th>
                  <th className="p-2 text-right">{t('admin.stock.production.colQty')}</th>
                  <th className="p-2 text-right">{t('admin.stock.production.colStd')}</th>
                  <th className="p-2 text-right">{t('admin.stock.production.colVariance')}</th>
                  {canViewCost ? (
                    <th className="p-2 text-right">{t('admin.stock.production.colValue')}</th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {d.lines.map((l) => {
                  const diff = varianceText(l.stdQty, l.qty)
                  return (
                    <tr key={l.id} className="border-b border-line last:border-b-0">
                      <td className="p-2">{formatSkuLabel(l)}</td>
                      <td className="p-2 text-right font-mono tabular-nums">
                        {`${formatQtyText(l.qty, locale)} ${l.baseUomCode}`}
                      </td>
                      <td className="p-2 text-right font-mono tabular-nums text-ink-soft">
                        {l.stdQty ? formatQtyText(l.stdQty, locale) : dash}
                      </td>
                      <td className="p-2 text-right font-mono tabular-nums text-ink-soft">
                        {diff === null ? dash : formatVariance(diff, locale)}
                      </td>
                      {canViewCost ? (
                        <td className="p-2 text-right font-mono tabular-nums">
                          {l.valueDelta !== null ? formatMoney(toMoney(Math.abs(l.valueDelta)), locale) : dash}
                        </td>
                      ) : null}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  )
}
