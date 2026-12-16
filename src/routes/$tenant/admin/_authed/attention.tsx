import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { AttentionSection } from '~/components/admin/attention/AttentionSection'
import { BelowCostSection } from '~/components/admin/attention/BelowCostSection'
import { CostPriceSection } from '~/components/admin/attention/CostPriceSection'
import {
  ATTENTION_TAB_IDS,
  ATTENTION_TAB_TITLE_KEYS,
  buildAttentionTabRules,
  type AttentionTabId,
} from '~/components/admin/attention/attention-tabs'
import { GapTable } from '~/components/admin/attention/GapTable'
import { Tabs, useToast, type TabItem } from '~/components/ui'
import {
  acceptManualAttentionFn,
  annotateGapFn,
  dismissAttentionFn,
  escalateAttentionFn,
  importPendingFileFn,
  listAttentionFn,
  listGapsFn,
} from '~/functions/sync/attention.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useUrlTab } from '~/hooks/use-url-tab'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { defaultTab, tabGuard, tabSearchShape } from '~/lib/admin-nav/tabs'
import type { PendingImportResult } from '~/modules/sync/shared'

const attentionSearchSchema = z.object(tabSearchShape(ATTENTION_TAB_IDS))

export const Route = createFileRoute('/$tenant/admin/_authed/attention')({
  validateSearch: attentionSearchSchema,
  staticData: { tabTitleKeys: ATTENTION_TAB_TITLE_KEYS },
  beforeLoad: (ctx) => {
    adminGuard('attention')(ctx)
    tabGuard<AttentionTabId>('attention', buildAttentionTabRules)(ctx)
    // The default tab depends on the member's permissions, so the canonical form is built per call.
    const rules = buildAttentionTabRules(ctx.context.session?.permissions ?? [])
    canonicalSearchGuard({ tab: defaultTab(rules) ?? undefined })(ctx)
  },
  component: AdminAttentionPage,
})

function AdminAttentionPage() {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const { session } = Route.useRouteContext()
  const toast = useToast()
  const queryClient = useQueryClient()

  const perms = session?.permissions ?? []
  const canManageAttention = perms.includes('user.manage')
  const canAnnotateGap = perms.includes('gap.annotate')
  const canFillCosts = perms.includes('inventory.cost_adjust')
  const canViewCost = perms.includes('inventory.view_cost')

  const { tab } = Route.useSearch()
  const navigate = Route.useNavigate()
  const rules = buildAttentionTabRules(perms)
  const { activeTab, setActiveTab } = useUrlTab<AttentionTabId>({
    rules,
    requested: tab,
    onNavigate: (next) => {
      void navigate({ search: (prev) => ({ ...prev, tab: next }) })
    },
  })
  const [importResult, setImportResult] = useState<PendingImportResult | null>(null)

  const { data: attentionItems = [] } = useQuery({
    queryKey: ['admin', slug, 'attention'],
    queryFn: () => listAttentionFn({ data: {} }),
    enabled: canManageAttention,
  })

  const { data: gaps = [] } = useQuery({
    queryKey: ['admin', slug, 'gaps'],
    queryFn: () => listGapsFn({ data: {} }),
    enabled: canAnnotateGap,
  })

  const refreshAttention = () =>
    queryClient.invalidateQueries({ queryKey: ['admin', slug, 'attention'] })

  const acceptMut = useMutation({
    mutationFn: (vars: { itemId: string; note?: string }) => acceptManualAttentionFn({ data: vars }),
    onSuccess: (res) => {
      if (!res.ok) {
        toast.show({ tone: 'danger', message: t('admin.settings.failed') })
        return
      }
      toast.show({ tone: 'success', message: t('admin.attention.resolvedToast') })
      void refreshAttention()
    },
  })

  const dismissMut = useMutation({
    mutationFn: (p: { itemId: string; reasonText: string }) =>
      dismissAttentionFn({ data: p }),
    onSuccess: (res) => {
      if (!res.ok) {
        toast.show({ tone: 'danger', message: t('admin.settings.failed') })
        return
      }
      toast.show({ tone: 'success', message: t('admin.attention.resolvedToast') })
      void refreshAttention()
    },
  })

  const escalateMut = useMutation({
    mutationFn: (itemId: string) => escalateAttentionFn({ data: { itemId } }),
    onSuccess: (res) => {
      if (!res.ok) {
        toast.show({ tone: 'danger', message: t('admin.settings.failed') })
        return
      }
      toast.show({ tone: 'success', message: t('admin.attention.resolvedToast') })
      void refreshAttention()
    },
  })

  const importMut = useMutation({
    mutationFn: (fileText: string) => importPendingFileFn({ data: { fileText } }),
    onSuccess: (res) => {
      if (!res.ok) {
        toast.show({ tone: 'danger', message: t('admin.settings.failed') })
        return
      }
      setImportResult(res.data)
      void refreshAttention()
    },
  })

  const annotateMut = useMutation({
    mutationFn: (p: { gapId: string; reasonText: string }) =>
      annotateGapFn({ data: p }),
    onSuccess: (res) => {
      if (!res.ok) {
        toast.show({ tone: 'danger', message: t('admin.settings.failed') })
        return
      }
      toast.show({ tone: 'success', message: t('admin.settings.saved') })
      void queryClient.invalidateQueries({ queryKey: ['admin', slug, 'gaps'] })
    },
  })

  const tabs: TabItem[] = []
  if (canManageAttention) {
    tabs.push({
      value: 'attention',
      label: t('admin.attention.tabAttention', { count: attentionItems.length }),
      content: (
        <div className="mt-6">
          <AttentionSection
            items={attentionItems}
            onAcceptManual={(itemId, note) => acceptMut.mutate({ itemId, note })}
            onDismiss={(itemId, reasonText) => dismissMut.mutate({ itemId, reasonText })}
            onEscalate={(id) => escalateMut.mutate(id)}
            onImportPending={(txt) => importMut.mutate(txt)}
            importResult={importResult}
            busy={
              acceptMut.isPending ||
              dismissMut.isPending ||
              escalateMut.isPending ||
              importMut.isPending
            }
          />
        </div>
      ),
    })
  }
  if (canAnnotateGap) {
    tabs.push({
      value: 'gaps',
      label: t('admin.attention.tabGaps'),
      content: (
        <div className="mt-6">
          <GapTable
            gaps={gaps}
            canAnnotate={canAnnotateGap}
            onAnnotate={(gapId, reasonText) => annotateMut.mutate({ gapId, reasonText })}
            busy={annotateMut.isPending}
          />
        </div>
      ),
    })
  }
  if (canFillCosts) {
    tabs.push({
      value: 'costs',
      label: t('admin.attention.tabCosts'),
      content: (
        <div className="mt-6">
          <CostPriceSection />
        </div>
      ),
    })
  }
  if (canViewCost) {
    tabs.push({
      value: 'losses',
      label: t('admin.attention.tabLosses'),
      content: (
        <div className="mt-6">
          <BelowCostSection />
        </div>
      ),
    })
  }

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-h1 font-semibold text-ink">{t('admin.attention.title')}</h1>
      <Tabs
        items={tabs}
        value={activeTab ?? 'attention'}
        onValueChange={setActiveTab}
        size="md"
        ariaLabel={t('admin.attention.tabsLabel')}
      />
    </div>
  )
}
