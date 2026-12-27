import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import { formatMoney, toMoney } from '~/lib/kernel'

/** Header cells for a line's cost and how it split between stock and cost of goods sold (BR-HPP-009). */
export function LineCostHeaders({ costLabel }: { costLabel: string }) {
  const { t } = useTranslation()
  return (
    <>
      <th className="p-2 text-right">{costLabel}</th>
      <th className="p-2 text-right">{t('admin.stock.gra.toStock')}</th>
      <th className="p-2 text-right">{t('admin.stock.gra.toCogs')}</th>
    </>
  )
}

export function LineCostCells({ cost, toStock, toCogs }: { cost: string; toStock: number | null; toCogs: number | null }) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const signed = (n: number | null) =>
    n === null ? t('common.dash') : `${n > 0 ? '+' : ''}${formatMoney(toMoney(n), locale)}`
  return (
    <>
      {[cost, signed(toStock), signed(toCogs)].map((text, i) => (
        <td key={i} className="p-2 text-right font-mono tabular-nums">
          {text}
        </td>
      ))}
    </>
  )
}
