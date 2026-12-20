import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Chip } from '~/components/ui'
import { useLang } from '~/hooks/use-lang'
import { useTranslate } from '~/hooks/use-translate'
import { formatBusinessDate } from '~/lib/kernel'
import { stockDocStatusChip, stockDocStatusLabel } from './stock-shared'

/** Status, cancel reason and the field grid of a stock document; `children` are the extra fields. */
export function StockDocSummary({
  doc,
  children,
}: {
  doc: {
    status: Parameters<typeof stockDocStatusChip>[0]
    cancelReason: string | null
    docNo: string
    businessDate: string
  }
  children: ReactNode
}) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const translate = useTranslate()
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Chip status={stockDocStatusChip(doc.status)} label={stockDocStatusLabel(translate, doc.status)} size="sm" />
        {doc.cancelReason ? (
          <span className="text-body-sm text-ink-soft">
            {t('admin.stock.cancel.reasonShown', { reason: doc.cancelReason })}
          </span>
        ) : null}
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-control border border-line p-3">
        <div>
          <dt className="text-caption text-ink-soft">{t('admin.stock.colDocNo')}</dt>
          <dd className="font-mono">{doc.docNo}</dd>
        </div>
        <div>
          <dt className="text-caption text-ink-soft">{t('admin.stock.colDate')}</dt>
          <dd>{formatBusinessDate(doc.businessDate, locale)}</dd>
        </div>
        {children}
      </dl>
    </>
  )
}
