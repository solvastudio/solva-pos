import type { ReactNode } from 'react'
import { ChevronRight } from '~/components/ui/icons'
import { useLang } from '~/hooks/use-lang'
import { formatMoney, type Money } from '~/lib/kernel'

/** Dense bill list (DESIGN CMP-11): one surface, hairline separators, no card per row. */
export function BillList({ children }: { children: ReactNode }) {
  return (
    <ul
      role="list"
      className="divide-y divide-line-subtle overflow-hidden rounded-card border border-line bg-surface"
    >
      {children}
    </ul>
  )
}

export interface BillRowProps {
  billRef: string
  tableCode: string
  caption: string
  /** `null` hides the amount: the bill's items are not on this device. */
  total: Money | null
  chip?: ReactNode
  /** Sits beside the row button, never inside it. */
  action?: ReactNode
  onOpen: () => void
}

export function BillRow({ billRef, tableCode, caption, total, chip, action, onOpen }: BillRowProps) {
  const { locale } = useLang()

  return (
    <li className="flex items-center">
      <button
        type="button"
        onClick={onOpen}
        className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none focus-visible:ring-inset"
      >
        <span className="flex h-10 min-w-10 shrink-0 items-center justify-center rounded-md bg-surface-sunken px-2 text-label-sm font-bold text-ink">
          <span className="max-w-24 truncate">{tableCode}</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-mono text-label font-bold text-ink">{billRef}</span>
          {caption ? <span className="block truncate text-caption text-ink-soft">{caption}</span> : null}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          {total !== null ? (
            <span className="font-mono text-num-md font-semibold text-ink tabular-nums">
              {formatMoney(total, locale)}
            </span>
          ) : null}
          {chip}
        </span>
        <ChevronRight className="size-4 shrink-0 text-ink-soft" aria-hidden="true" />
      </button>
      {action ? <div className="shrink-0 pr-4">{action}</div> : null}
    </li>
  )
}
