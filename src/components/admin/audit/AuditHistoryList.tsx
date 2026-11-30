import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { listAuditFn } from '~/functions/audit/audit.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import type { AuditLogView } from '~/modules/audit/shared'
import { AuditDetailPanel } from './AuditDetailPanel'
import { AuditPager } from './AuditPager'
import { AuditTable } from './AuditTable'

const PAGE_SIZE = 20

export interface AuditHistoryListProps {
  /** Entity type of the record, e.g. `product`. */
  entityType: string
  entityId: string
  canViewSensitive: boolean
}

/** History tab body: every audit entry of one record plus entries whose parent is that record. */
export function AuditHistoryList({ entityType, entityId, canViewSensitive }: AuditHistoryListProps) {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const [cursors, setCursors] = useState<Array<number | null>>([null])
  const [selected, setSelected] = useState<AuditLogView | null>(null)
  const cursor = cursors[cursors.length - 1] ?? null

  const { data, isLoading, isError } = useQuery({
    queryKey: ['admin', slug, 'audit', 'history', entityType, entityId, cursor],
    queryFn: () =>
      listAuditFn({
        data: { historyEntityType: entityType, historyEntityId: entityId, cursor, limit: PAGE_SIZE },
      }),
    placeholderData: keepPreviousData,
  })

  const rows = data?.rows ?? []
  const from = (cursors.length - 1) * PAGE_SIZE + 1
  const to = from + rows.length - 1
  const total = data?.total ?? 0

  if (isError) {
    return <p className="text-body text-danger-ink">{t('admin.audit.loadFailed')}</p>
  }

  return (
    <div className="flex flex-col gap-4">
      <AuditTable
        rows={rows}
        loading={isLoading}
        pageSize={PAGE_SIZE}
        onSelect={setSelected}
        emptyTitle={t('admin.audit.history.emptyTitle')}
      />
      <AuditPager
        from={from}
        to={to}
        total={total}
        page={cursors.length}
        totalPages={Math.max(1, Math.ceil(total / PAGE_SIZE))}
        canPrev={cursors.length > 1}
        canNext={data?.nextCursor != null}
        onPrev={() => setCursors((c) => c.slice(0, -1))}
        onNext={() => data?.nextCursor != null && setCursors((c) => [...c, data.nextCursor])}
      />
      <AuditDetailPanel row={selected} onClose={() => setSelected(null)} canViewSensitive={canViewSensitive} />
    </div>
  )
}
