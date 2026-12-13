import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { DirtyBlocker } from '~/components/admin/DirtyBlocker'
import { BusinessTypeInfo } from '~/components/admin/settings/BusinessTypeInfo'
import { LegalEntitiesSection } from '~/components/admin/settings/LegalEntitiesSection'
import { OutletsSection } from '~/components/admin/settings/OutletsSection'
import { PaymentMethodsTable } from '~/components/admin/settings/PaymentMethodsTable'
import { ReceiptSettingsForm } from '~/components/admin/settings/ReceiptSettingsForm'
import {
  SETTINGS_TAB_IDS,
  SETTINGS_TAB_RULES,
  SETTINGS_TAB_TITLE_KEYS,
  type SettingsTabId,
} from '~/components/admin/settings/settings-tabs'
import { TaxSettingsSection } from '~/components/admin/settings/TaxSettingsSection'
import { Field, Select, Tabs, useToast, type TabItem } from '~/components/ui'
import {
  addTaxRateFn,
  getOutletFullSettingsFn,
  listPaymentMethodsFn,
  savePaymentMethodFn,
  updateOutletTaxSettingsFn,
  updateReceiptSettingFn,
  uploadOutletLogoFn,
} from '~/functions/identity/settings.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useUrlTab } from '~/hooks/use-url-tab'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { tabSearchShape } from '~/lib/admin-nav/tabs'
import type {
  AddTaxRateInput,
  SavePaymentMethodInput,
  UpdateOutletTaxSettingsInput,
  UpdateReceiptSettingInput,
} from '~/modules/identity/shared'
import { legalEntitiesQueryOptions, outletsQueryOptions } from '~/queries/identity.queries'
import { qk } from '~/queries/keys'

const settingsSearchSchema = z.object(tabSearchShape(SETTINGS_TAB_IDS))

// `general` is the default tab, so `?tab=general` is not written to the URL.
const canonicalSettingsSearch = canonicalSearchGuard({ tab: 'general' })

export const Route = createFileRoute('/$tenant/admin/_authed/settings')({
  validateSearch: settingsSearchSchema,
  staticData: { tabTitleKeys: SETTINGS_TAB_TITLE_KEYS },
  beforeLoad: (ctx) => {
    adminGuard('settings')(ctx)
    canonicalSettingsSearch(ctx)
  },
  loader: async ({ params, context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(legalEntitiesQueryOptions(params.tenant)),
      context.queryClient.ensureQueryData(outletsQueryOptions(params.tenant)),
    ])
  },
  component: AdminSettingsPage,
})

function AdminSettingsPage() {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const { session } = Route.useRouteContext()
  const toast = useToast()
  const queryClient = useQueryClient()
  const outletSelectId = useId()

  const { tab } = Route.useSearch()
  const navigate = Route.useNavigate()
  const { activeTab, setActiveTab } = useUrlTab<SettingsTabId>({
    rules: SETTINGS_TAB_RULES,
    requested: tab,
    onNavigate: (next) => {
      void navigate({ search: (prev) => ({ ...prev, tab: next }) })
    },
  })
  // Draft of the active tab's form (tax or receipt); those forms unmount when the tab changes.
  const [tabDirty, setTabDirty] = useState(false)
  const canManageTenantWide = session?.outletIds === null
  const canViewAudit = session?.permissions.includes('audit.view') ?? false
  const canViewAuditSensitive = session?.permissions.includes('audit.view_sensitive') ?? false

  const { data: outlets = [] } = useQuery(outletsQueryOptions(slug))
  const [selectedOutletId, setSelectedOutletId] = useState<string>(() => outlets[0]?.id ?? '')

  useEffect(() => {
    if (!selectedOutletId && outlets[0]?.id) {
      setSelectedOutletId(outlets[0].id)
    }
  }, [outlets, selectedOutletId])

  const selectedOutlet = useMemo(
    () => outlets.find((o) => o.id === selectedOutletId) ?? outlets[0] ?? null,
    [outlets, selectedOutletId],
  )

  const outletSettingsQuery = useQuery({
    queryKey: ['admin', slug, 'outlet-settings', selectedOutlet?.id ?? ''],
    queryFn: () =>
      getOutletFullSettingsFn({
        data: { outletId: selectedOutlet!.id },
      }),
    enabled: Boolean(selectedOutlet?.id),
  })

  const paymentMethodsQuery = useQuery({
    queryKey: ['admin', slug, 'payment-methods'],
    queryFn: () => listPaymentMethodsFn(),
  })

  const invalidateOutletSettings = async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: ['admin', slug, 'outlet-settings', selectedOutlet?.id ?? ''],
      }),
      queryClient.invalidateQueries({ queryKey: qk.outlets(slug) }),
    ])
  }

  const updateTaxMutation = useMutation({
    mutationFn: (data: UpdateOutletTaxSettingsInput) => updateOutletTaxSettingsFn({ data }),
    onSuccess: async (res) => {
      if (!res.ok) {
        toast.show({
          tone: 'danger',
          message: t(res.errorKey, { ...res.errorParams, defaultValue: t('admin.settings.failed') }),
        })
        return
      }
      await invalidateOutletSettings()
      await queryClient.invalidateQueries({ queryKey: qk.dualTaxState(slug) })
      toast.show({ tone: 'success', message: t('admin.settings.saved') })
    },
    onError: () => {
      toast.show({ tone: 'danger', message: t('admin.settings.failed') })
    },
  })

  const addTaxRateMutation = useMutation({
    mutationFn: (data: AddTaxRateInput) => addTaxRateFn({ data }),
    onSuccess: async (res) => {
      if (!res.ok) {
        toast.show({
          tone: 'danger',
          message: t(res.errorKey, { ...res.errorParams, defaultValue: t('admin.settings.failed') }),
        })
        return
      }
      await invalidateOutletSettings()
      await queryClient.invalidateQueries({ queryKey: qk.dualTaxState(slug) })
      toast.show({ tone: 'success', message: t('admin.settings.saved') })
    },
    onError: () => {
      toast.show({ tone: 'danger', message: t('admin.settings.failed') })
    },
  })

  const updateReceiptMutation = useMutation({
    mutationFn: (data: UpdateReceiptSettingInput) => updateReceiptSettingFn({ data }),
    onSuccess: async (res) => {
      if (!res.ok) {
        toast.show({
          tone: 'danger',
          message: t(res.errorKey, { ...res.errorParams, defaultValue: t('admin.settings.failed') }),
        })
        return
      }
      await invalidateOutletSettings()
      await queryClient.invalidateQueries({ queryKey: qk.dualTaxState(slug) })
      toast.show({ tone: 'success', message: t('admin.settings.saved') })
    },
    onError: () => {
      toast.show({ tone: 'danger', message: t('admin.settings.failed') })
    },
  })

  const uploadLogoMutation = useMutation({
    mutationFn: (base64Data: string) =>
      uploadOutletLogoFn({
        data: {
          outletId: selectedOutlet!.id,
          base64Data,
        },
      }),
    onSuccess: async (res) => {
      if (!res.ok) {
        toast.show({
          tone: 'danger',
          message: t(res.errorKey, { ...res.errorParams, defaultValue: t('admin.settings.failed') }),
        })
        return
      }
      await invalidateOutletSettings()
      toast.show({ tone: 'success', message: t('admin.settings.receipt.logoUploaded') })
    },
    onError: () => {
      toast.show({ tone: 'danger', message: t('admin.settings.failed') })
    },
  })

  const savePaymentMethodMutation = useMutation({
    mutationFn: (data: SavePaymentMethodInput) => savePaymentMethodFn({ data }),
    onSuccess: async (res) => {
      if (!res.ok) {
        toast.show({
          tone: 'danger',
          message: t(res.errorKey, { defaultValue: t('admin.settings.failed') }),
        })
        if (res.errorKey === 'admin.settings.paymentMethods.errVersionConflict') {
          // Refresh the list so the next Edit starts from the current version.
          await queryClient.invalidateQueries({ queryKey: ['admin', slug, 'payment-methods'] })
        }
        return
      }
      await queryClient.invalidateQueries({ queryKey: ['admin', slug, 'payment-methods'] })
      toast.show({ tone: 'success', message: t('admin.settings.saved') })
    },
    onError: () => {
      toast.show({ tone: 'danger', message: t('admin.settings.failed') })
    },
  })

  const outletSelector =
    outlets.length > 0 ? (
      <div className="mb-4 max-w-xs">
        <Field label={t('admin.settings.selectOutletLabel')} htmlFor={outletSelectId}>
          <Select
            id={outletSelectId}
            value={selectedOutlet?.id ?? ''}
            onValueChange={setSelectedOutletId}
            options={outlets.map((o) => ({
              value: o.id,
              label: `${o.name} (${o.code})`,
            }))}
          />
        </Field>
      </div>
    ) : null

  const tabItems: readonly TabItem[] = [
    {
      value: 'general',
      label: t('admin.settings.tabGeneral'),
      content: (
        <div className="mt-6 flex flex-col gap-10">
          <BusinessTypeInfo businessType={session?.businessType ?? 'BOTH'} />
          <LegalEntitiesSection
            tenantSlug={slug}
            canManageTenantWide={canManageTenantWide}
          />
          <OutletsSection
            tenantSlug={slug}
            canCreateOutlet={canManageTenantWide}
            canViewAudit={canViewAudit}
            canViewAuditSensitive={canViewAuditSensitive}
          />
        </div>
      ),
    },
    {
      value: 'tax',
      label: t('admin.settings.tabTax'),
      content: (
        <div className="mt-6">
          {outletSelector}
          {outletSettingsQuery.data ? (
            <TaxSettingsSection
              tax={outletSettingsQuery.data.tax}
              taxRates={outletSettingsQuery.data.taxRates}
              isPending={updateTaxMutation.isPending || addTaxRateMutation.isPending}
              onDirtyChange={setTabDirty}
              onSaveTaxSettings={async (input) => {
                await updateTaxMutation.mutateAsync(input)
              }}
              onAddTaxRate={async (input) => {
                await addTaxRateMutation.mutateAsync(input)
              }}
            />
          ) : null}
        </div>
      ),
    },
    {
      value: 'receipt',
      label: t('admin.settings.tabReceipt'),
      content: (
        <div className="mt-6">
          {outletSelector}
          {outletSettingsQuery.data && selectedOutlet ? (
            <ReceiptSettingsForm
              outletId={selectedOutlet.id}
              outletName={selectedOutlet.name}
              receipt={outletSettingsQuery.data.receipt}
              isPending={updateReceiptMutation.isPending || uploadLogoMutation.isPending}
              onDirtyChange={setTabDirty}
              onSaveReceipt={async (input) => {
                await updateReceiptMutation.mutateAsync(input)
              }}
              onUploadLogo={async (base64Data) => {
                await uploadLogoMutation.mutateAsync(base64Data)
              }}
            />
          ) : null}
        </div>
      ),
    },
    {
      value: 'payment-methods',
      label: t('admin.settings.tabPaymentMethods'),
      content: (
        <div className="mt-6">
          <PaymentMethodsTable
            methods={paymentMethodsQuery.data ?? []}
            isPending={savePaymentMethodMutation.isPending}
            canViewAudit={canViewAudit}
            canViewAuditSensitive={canViewAuditSensitive}
            onSaveMethod={async (input) => {
              try {
                const res = await savePaymentMethodMutation.mutateAsync(input)
                return res.ok
              } catch {
                // `onError` already shows the failure toast; keep the dialog open with the user's input.
                return false
              }
            }}
          />
        </div>
      ),
    },
  ]

  return (
    <div className="flex flex-col gap-6">
      <DirtyBlocker dirty={tabDirty} />
      <h1 className="text-h1 font-semibold text-ink">{t('admin.settings.title')}</h1>
      <Tabs
        items={tabItems}
        value={activeTab ?? 'general'}
        onValueChange={setActiveTab}
        size="md"
        ariaLabel={t('admin.settings.tabsLabel')}
      />
    </div>
  )
}
