import { formatMoney, toMoney, type LocaleId } from '~/lib/kernel'
import { cn } from '~/lib/cn'

export interface RefundRowsProps {
  rows: readonly { method_name: string; amount_applied: number }[]
  locale: LocaleId
  rowClassName?: string
}

/** Per-method breakdown of a refund; a single method adds nothing to the total, so it is hidden. */
export function RefundRows({ rows, locale, rowClassName }: RefundRowsProps) {
  if (rows.length < 2) return null
  return rows.map((r, i) => (
    <div
      key={`${r.method_name}-${i}`}
      className={cn('flex justify-between text-ink-soft', rowClassName)}
    >
      <span>{r.method_name}</span>
      <span className="font-mono">{formatMoney(toMoney(r.amount_applied), locale)}</span>
    </div>
  ))
}
