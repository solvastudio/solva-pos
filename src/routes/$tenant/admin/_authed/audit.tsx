import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AuditDetailPanel } from '~/components/admin/audit/AuditDetailPanel'
import { AuditFilters } from '~/components/admin/audit/AuditFilters'
import { AuditPager } from '~/components/admin/audit/AuditPager'
import { AuditTable } from '~/components/admin/audit/AuditTable'
import {
  EMPTY_AUDIT_FILTERS,
  buildAuditExportUrl,
  toAuditListInput,
  type AuditFiltersState,
} from '~/components/admin/audit/audit-filters'
import { useToast } from '~/components/ui'
import {
  listAuditFilterOptionsFn,
  listAuditFn,
  verifyAuditChainFn,
} from '~/functions/audit/audit.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { tenantHref } from '~/lib/tenancy/tenant-href'
import type { AuditLogView, VerifyChainStatus } from '~/modules/audit/shared'

const PAGE_SIZE = 50

export const Route = createFileRoute('/$tenant/admin/_authed/audit')({
  beforeLoad: ({ params, context }) => {
    const perms = context.session?.permissions ?? []
    if (!perms.includes('audit.view')) {
      throw redirect({ href: tenantHref(params.tenant, '/admin') })
    }
  },
  component: AdminAuditPage,
})

function AdminAuditPage() {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const { session } = Route.useRouteContext()
  const toast = useToast()
  const canViewSensitive = (session?.permissions ?? []).includes('audit.view_sensitive')

  const [filters, setFilters] = useState<AuditFiltersState>(EMPTY_AUDIT_FILTERS)
  const [cursors, setCursors] = useState<Array<number | null>>([null])
  const [selected, setSelected] = useState<AuditLogView | null>(null)
  const [verifyResult, setVerifyResult] = useState<VerifyChainStatus | null>(null)
  const cursor = cursors[cursors.length - 1] ?? null

  const changeFilters = useCallback((next: AuditFiltersState) => {
    setFilters(next)
    setCursors([null])
  }, [])

  const { data: options } = useQuery({
    queryKey: ['admin', slug, 'audit', 'options'],
    queryFn: () => listAuditFilterOptionsFn(),
  })

  const { data, isLoading, isError } = useQuery({
    queryKey: ['admin', slug, 'audit', 'list', filters, cursor],
    queryFn: () => listAuditFn({ data: toAuditListInput(filters, cursor, PAGE_SIZE) }),
    placeholderData: keepPreviousData,
  })

  const verifyMut = useMutation({
    mutationFn: () => verifyAuditChainFn(),
    onSuccess: (res) => {
      if (res.ok) setVerifyResult(res.data)
    },
  })

  function handleExport() {
    const url = buildAuditExportUrl(`/${slug}`, filters)
    if (!url) {
      toast.show({ tone: 'danger', message: t('admin.audit.exportNeedsRange') })
      return
    }
    window.location.assign(url)
  }

  const rows = data?.rows ?? []
  const total = data?.total ?? 0
  const from = (cursors.length - 1) * PAGE_SIZE + 1
  const to = from + rows.length - 1

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-h1 font-semibold text-ink">{t('admin.audit.title')}</h1>

      <AuditFilters
        value={filters}
        onChange={changeFilters}
        options={options}
        onExport={handleExport}
        onVerify={() => verifyMut.mutate()}
        busy={verifyMut.isPending}
      />

      {verifyResult ? (
        <div
          role="status"
          className={`rounded-control p-3 text-body-sm ${
            verifyResult.ok ? 'bg-success-soft text-success-ink' : 'bg-danger-soft text-danger-ink'
          }`}
        >
          {verifyResult.ok
            ? t('admin.audit.verifyOk', { checked: verifyResult.checked })
            : t('admin.audit.verifyBroken', {
                seq: verifyResult.brokenAtSeq,
                reason: verifyResult.reason,
              })}
        </div>
      ) : null}

      {isError ? (
        <p className="text-body text-danger-ink">{t('admin.audit.loadFailed')}</p>
      ) : (
        <AuditTable rows={rows} loading={isLoading} pageSize={PAGE_SIZE} onSelect={setSelected} />
      )}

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

      <AuditDetailPanel
        row={selected}
        onClose={() => setSelected(null)}
        canViewSensitive={canViewSensitive}
      />
    </div>
  )
}
