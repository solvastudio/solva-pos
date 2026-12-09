import { useMutation, useQuery } from '@tanstack/react-query'
import { createFileRoute, stripSearchParams, useRouter, useRouterState } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BusyRegion } from '~/components/admin/BusyRegion'
import { AuditDetailPanel } from '~/components/admin/audit/AuditDetailPanel'
import { AuditFilters } from '~/components/admin/audit/AuditFilters'
import { AuditPager } from '~/components/admin/audit/AuditPager'
import { AuditTable } from '~/components/admin/audit/AuditTable'
import { buildAuditExportUrl, toAuditListInput } from '~/components/admin/audit/audit-filters'
import {
  auditSearchSchema,
  filtersToSearch,
  searchToFilters,
} from '~/components/admin/audit/audit-search'
import { useToast } from '~/components/ui'
import {
  listAuditFilterOptionsFn,
  listAuditFn,
  verifyAuditChainFn,
} from '~/functions/audit/audit.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useKeepPreviousQuery } from '~/hooks/use-keep-previous-query'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import type { AuditLogView, VerifyChainStatus } from '~/modules/audit/shared'

declare module '@tanstack/history' {
  interface HistoryState {
    /** Set when this audit page was opened with "Next", so "Previous" can use the browser Back. */
    auditPaged?: boolean
  }
}

const PAGE_SIZE = 50

const AUDIT_DEFAULTS = auditSearchSchema.parse({})
const canonicalAuditSearch = canonicalSearchGuard(AUDIT_DEFAULTS)

export const Route = createFileRoute('/$tenant/admin/_authed/audit')({
  validateSearch: auditSearchSchema,
  search: { middlewares: [stripSearchParams(AUDIT_DEFAULTS)] },
  beforeLoad: (ctx) => {
    adminGuard('audit')(ctx)
    canonicalAuditSearch(ctx)
  },
  component: AdminAuditPage,
})

function AdminAuditPage() {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const { session } = Route.useRouteContext()
  const toast = useToast()
  const router = useRouter()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const paged = useRouterState({ select: (s) => s.location.state.auditPaged === true })
  const canViewSensitive = (session?.permissions ?? []).includes('audit.view_sensitive')

  // The outlet filter is local state (it is not part of the URL).
  const [outletId, setOutletId] = useState('')
  const [selected, setSelected] = useState<AuditLogView | null>(null)
  const [verifyResult, setVerifyResult] = useState<VerifyChainStatus | null>(null)

  const filters = searchToFilters(search, outletId)
  const cursor = search.cursor ?? null

  // Applying filters starts again from the first page, so the cursor is not carried over.
  const changeFilters = (next: typeof filters) => {
    setOutletId(next.outletId)
    void navigate({ search: filtersToSearch(next), replace: true })
  }

  const { data: options } = useQuery({
    queryKey: ['admin', slug, 'audit', 'options'],
    queryFn: () => listAuditFilterOptionsFn(),
  })

  const { query, busy } = useKeepPreviousQuery({
    queryKey: ['admin', slug, 'audit', 'list', filters, cursor],
    queryFn: () => listAuditFn({ data: toAuditListInput(filters, cursor, PAGE_SIZE) }),
  })
  const { data, isLoading, isError } = query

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

  const goNext = () => {
    if (data?.nextCursor == null) return
    const nextCursor = data.nextCursor
    void navigate({
      search: (prev) => ({ ...prev, riskOnly: prev.riskOnly || undefined, cursor: nextCursor }),
      state: { auditPaged: true },
    })
  }

  const goPrev = () => {
    if (paged) {
      router.history.back()
      return
    }
    void navigate({
      search: (prev) => ({ ...prev, riskOnly: prev.riskOnly || undefined, cursor: undefined }),
      replace: true,
    })
  }

  const rows = data?.rows ?? []
  const total = data?.total ?? 0
  const offset = data?.offset ?? 0
  const from = offset + 1
  const to = offset + rows.length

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
        <BusyRegion busy={busy}>
          <AuditTable rows={rows} loading={isLoading} pageSize={PAGE_SIZE} onSelect={setSelected} />
        </BusyRegion>
      )}

      <AuditPager
        from={from}
        to={to}
        total={total}
        page={Math.floor(offset / PAGE_SIZE) + 1}
        totalPages={Math.max(1, Math.ceil(total / PAGE_SIZE))}
        canPrev={cursor !== null}
        canNext={data?.nextCursor != null}
        onPrev={goPrev}
        onNext={goNext}
      />

      <AuditDetailPanel
        row={selected}
        onClose={() => setSelected(null)}
        canViewSensitive={canViewSensitive}
      />
    </div>
  )
}
