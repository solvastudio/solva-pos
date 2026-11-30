import { useTranslation } from 'react-i18next'
import { Chip, DataTable, type DataTableColumn } from '~/components/ui'
import { useIsClient } from '~/hooks/use-is-client'
import type { LocaleId } from '~/lib/kernel'
import type { AuditLogView } from '~/modules/audit/shared'
import { describeAuditEntry } from './audit-sentence'
import { formatBrowserDateTime } from './audit-time'

export interface AuditTableProps {
  rows: readonly AuditLogView[]
  loading?: boolean
  /** Must be >= the number of rows loaded per page so the table never paginates by itself. */
  pageSize: number
  onSelect: (row: AuditLogView) => void
  emptyTitle?: string
}

/** Read-only audit list. Never renders edit or delete actions on any entry. */
export function AuditTable({ rows, loading = false, pageSize, onSelect, emptyTitle }: AuditTableProps) {
  const { t, i18n } = useTranslation()
  const locale: LocaleId = i18n.language === 'en-US' ? 'en-US' : 'id-ID'
  const isClient = useIsClient()

  const columns: readonly DataTableColumn<AuditLogView>[] = [
    {
      id: 'time',
      header: t('admin.audit.col.time'),
      cell: (r) => (
        <span className="whitespace-nowrap tabular-nums text-body-sm text-ink-soft">
          {isClient ? formatBrowserDateTime(r.occurredAt, locale) : t('common.dash')}
        </span>
      ),
    },
    {
      id: 'summary',
      header: t('admin.audit.col.summary'),
      hideOnMobileCard: true,
      cell: (r) => (
        <button
          type="button"
          onClick={() => onSelect(r)}
          className="rounded-xs text-left text-body text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          {describeAuditEntry(r, t, locale)}
        </button>
      ),
    },
    {
      id: 'risk',
      header: t('admin.audit.col.risk'),
      cell: (r) =>
        r.risk === 'HIGH' ? (
          <Chip status="needs_attention" label={t('admin.audit.risk.high')} size="sm" />
        ) : (
          <span className="text-ink-muted">{t('common.dash')}</span>
        ),
    },
  ]

  return (
    <DataTable
      caption={t('admin.audit.caption')}
      columns={columns}
      rows={rows}
      getRowKey={(r) => r.id}
      loading={loading}
      pageSize={pageSize}
      emptyTitle={emptyTitle ?? t('admin.audit.emptyTitle')}
      emptyDescription={t('admin.audit.emptyDescription')}
      mobileTitle={(r) => (
        <button
          type="button"
          onClick={() => onSelect(r)}
          className="rounded-xs text-left text-body text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          {describeAuditEntry(r, t, locale)}
        </button>
      )}
    />
  )
}
