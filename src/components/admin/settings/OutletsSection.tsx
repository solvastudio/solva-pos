import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, DataTable, Plus, Store, useToast } from '~/components/ui'
import {
  createOutletFn,
  getOutletDeactivationImpactFn,
  updateOutletFn,
} from '~/functions/identity/org.fn'
import { useFormIssues } from '~/hooks/use-form-issues'
import { OutletFormDialog, outletFieldIds, type OutletFormValues } from './OutletFormDialog'
import { buildOutletColumns } from './outlet-table-columns'
import {
  createOutletSchema,
  updateOutletSchema,
  type OutletView,
  type PriceTaxMode,
} from '~/modules/identity/shared'
import { legalEntitiesQueryOptions, outletsQueryOptions } from '~/queries/identity.queries'
import { qk } from '~/queries/keys'

export interface OutletsSectionProps {
  tenantSlug: string
  canCreateOutlet: boolean
  canViewAudit?: boolean
  canViewAuditSensitive?: boolean
}

const EMPTY_OUTLET_FORM: OutletFormValues = {
  legalEntityId: '',
  code: '',
  name: '',
  address: '',
  phone: '',
  timezone: 'Asia/Jakarta',
  dayCutoffTime: '00:00',
  priceTaxMode: '',
  taxProfile: 'NONE',
  isActive: true,
}

export function OutletsSection({
  tenantSlug,
  canCreateOutlet,
  canViewAudit = false,
  canViewAuditSensitive = false,
}: OutletsSectionProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()
  const formIdPrefix = useId()
  const { data: outlets = [], isLoading } = useQuery(outletsQueryOptions(tenantSlug))
  const { data: entities = [] } = useQuery(legalEntitiesQueryOptions(tenantSlug))

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<OutletView | null>(null)
  const [values, setValues] = useState<OutletFormValues>(EMPTY_OUTLET_FORM)
  const { legalEntityId, code, name, address, phone, timezone, dayCutoffTime, priceTaxMode, taxProfile, isActive } = values
  const patchValues = (patch: Partial<OutletFormValues>) => setValues((cur) => ({ ...cur, ...patch }))
  const [formError, setFormError] = useState<string | null>(null)

  const deactivating = Boolean(editing?.isActive) && !values.isActive
  const impactQuery = useQuery({
    queryKey: ['admin', tenantSlug, 'outlet-deactivation', editing?.id],
    queryFn: () => getOutletDeactivationImpactFn({ data: { outletId: editing!.id } }),
    enabled: deactivating,
    // A shift or bill closed a moment ago must not still be counted.
    staleTime: 0,
  })

  const saveMutation = useMutation({
    retry: 0,
    mutationFn: async () => {
      if (editing) {
        return updateOutletFn({
          data: {
            id: editing.id,
            name: name.trim(),
            address: address.trim() || null,
            phone: phone.trim() || null,
            timezone,
            dayCutoffTime: dayCutoffTime.trim(),
            isActive,
          },
        })
      }
      return createOutletFn({
        data: {
          legalEntityId,
          code: code.trim(),
          name: name.trim(),
          address: address.trim() || null,
          phone: phone.trim() || null,
          timezone,
          dayCutoffTime: dayCutoffTime.trim(),
          priceTaxMode: priceTaxMode as PriceTaxMode,
          taxProfile,
        },
      })
    },
    onSuccess: (res) => {
      if (!res.ok) {
        setFormError(
          t(res.errorKey, { ...res.errorParams, defaultValue: t('admin.settings.failed') }),
        )
        return
      }
      void queryClient.invalidateQueries({ queryKey: qk.outlets(tenantSlug) })
      void queryClient.invalidateQueries({ queryKey: qk.registers(tenantSlug) })
      toast.show({ tone: 'success', message: t('admin.settings.saved') })
      if (!editing) {
        toast.show({ tone: 'info', message: t('admin.settings.outletCreatedAccessHint') })
      }
      setDialogOpen(false)
    },
    onError: () => {
      setFormError(t('admin.settings.failed'))
    },
  })

  function applyForm(row: OutletView | null) {
    setEditing(row)
    setValues({
      legalEntityId: row ? row.legalEntityId : (entities[0]?.id ?? ''),
      code: row?.code ?? '',
      name: row?.name ?? '',
      address: row?.address ?? '',
      phone: row?.phone ?? '',
      timezone: row?.timezone ?? 'Asia/Jakarta',
      dayCutoffTime: row?.dayCutoffTime ?? '00:00',
      priceTaxMode: row?.priceTaxMode ?? '',
      taxProfile: row?.taxProfile ?? 'NONE',
      isActive: row?.isActive ?? true,
    })
    form.reset()
    setFormError(null)
    setDialogOpen(true)
  }

  function openCreate() {
    applyForm(null)
  }

  function openEdit(row: OutletView) {
    applyForm(row)
  }

  const ids = outletFieldIds(formIdPrefix)

  // Parsed on every render so that, once shown, each message follows its input (DESIGN CMP-28).
  const schemaResult = editing
    ? updateOutletSchema.safeParse({
        id: editing.id,
        name: name.trim(),
        address: address.trim() || null,
        phone: phone.trim() || null,
        timezone,
        dayCutoffTime: dayCutoffTime.trim(),
        isActive,
      })
    : createOutletSchema.safeParse({
        legalEntityId,
        code: code.trim(),
        name: name.trim(),
        address: address.trim() || null,
        phone: phone.trim() || null,
        timezone,
        dayCutoffTime: dayCutoffTime.trim(),
        priceTaxMode: priceTaxMode || undefined,
        taxProfile,
      })

  function issueMessage(key: string): string {
    const required = (field: string) => t('validation.fieldRequired', { field })
    const select = (field: string) => t('validation.selectRequired', { field })
    if (key === 'code') return t('admin.settings.outlet.codeInvalid')
    if (key === 'legalEntityId') return select(t('admin.settings.outlet.legalEntityLabel'))
    if (key === 'priceTaxMode') return select(t('admin.settings.outlet.priceTaxModeLabel'))
    if (key === 'name') return required(t('admin.settings.outlet.nameLabel'))
    if (key === 'dayCutoffTime') return t('validation.timeHhMm')
    return t('validation.required')
  }

  const errors: Record<string, string> = {}
  for (const issue of schemaResult.error?.issues ?? []) {
    const key = String(issue.path[0] ?? 'form')
    errors[key] ??= issueMessage(key)
  }

  // In on-screen order, so the first failing field takes focus.
  const focusIds = {
    legalEntityId: ids.entity,
    code: ids.code,
    name: ids.name,
    dayCutoffTime: ids.cutoff,
    priceTaxMode: ids.taxMode,
    address: ids.address,
    phone: ids.phone,
  }
  const form = useFormIssues(
    Object.entries(focusIds)
      .filter(([field]) => errors[field])
      .map(([field, focusId]) => ({ field, focusId })),
  )
  const fieldError = (field: keyof typeof focusIds) => (form.has(field) ? errors[field] : undefined)

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError(null)
    if (!form.guard() || !schemaResult.success) return
    saveMutation.mutate()
  }

  const timeSettingsChanged = Boolean(
    editing && (timezone !== editing.timezone || dayCutoffTime.trim() !== editing.dayCutoffTime),
  )

  const tzOptions = [
    { value: 'Asia/Jakarta', label: t('admin.settings.outlet.tzWib') },
    { value: 'Asia/Makassar', label: t('admin.settings.outlet.tzWita') },
    { value: 'Asia/Jayapura', label: t('admin.settings.outlet.tzWit') },
  ]

  const entityOptions = entities.map((e) => ({ value: e.id, label: e.name }))
  const isPkp = (entityId: string) => entities.some((e) => e.id === entityId && e.isPkp)
  // PPN needs a PKP entity (FR-TNT-002). PPN_PB1 is only reachable by changing an existing outlet.
  const profiles = isPkp(legalEntityId) ? (['NONE', 'PPN', 'PB1'] as const) : (['NONE', 'PB1'] as const)
  const taxProfileOptions = profiles.map((p) => ({
    value: p,
    label: t(`admin.settings.tax.profile${p}`),
  }))

  const columns = buildOutletColumns(t, { canViewAudit, canViewAuditSensitive, onEdit: openEdit })


  return (
    <section aria-labelledby="outlets-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="outlets-heading" className="text-h2 font-semibold text-ink">
          {t('admin.settings.outlet.sectionTitle')}
        </h2>
        {canCreateOutlet ? (
          <Button
            variant="primary"
            size="md"
            leadingIcon={<Plus className="size-4" aria-hidden="true" />}
            disabled={entities.length === 0}
            onClick={openCreate}
          >
            {t('admin.settings.outlet.addButton')}
          </Button>
        ) : null}
      </div>

      <DataTable
        caption={t('admin.settings.outlet.sectionTitle')}
        columns={columns}
        rows={outlets}
        loading={isLoading}
        getRowKey={(r) => r.id}
        emptyIcon={<Store className="size-8" aria-hidden="true" />}
        emptyTitle={t('admin.settings.outlet.emptyTitle')}
        emptyDescription={t('admin.settings.outlet.emptyDesc')}
        mobileActions={(row) => (
          <Button variant="ghost" size="md" onClick={() => openEdit(row)}>
            {t('common.edit')}
          </Button>
        )}
      />

      <OutletFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        editing={editing}
        values={values}
        onChange={patchValues}
        ids={ids}
        fieldError={(field) => fieldError(field as keyof typeof focusIds)}
        hasIssue={(field) => form.has(field)}
        formError={formError}
        timeSettingsChanged={timeSettingsChanged}
        deactivating={deactivating}
        deactivationCounts={impactQuery.data}
        entityOptions={entityOptions}
        tzOptions={tzOptions}
        taxProfileOptions={taxProfileOptions}
        isPkp={isPkp}
        saving={saveMutation.isPending}
        onSubmit={handleSubmit}
      />
    </section>
  )
}
