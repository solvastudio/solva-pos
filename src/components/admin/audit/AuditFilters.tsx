import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { outletOptionLabel } from '~/components/admin/outlet-option-label'
import { ExportCsvButton } from '~/components/admin/ExportCsvButton'
import { Button, Card, Checkbox, DateInput, Field, Input, Select } from '~/components/ui'
import { AUDIT_GROUPS, type AuditFilterOptions } from '~/modules/audit/shared'
import { EMPTY_AUDIT_FILTERS, type AuditFiltersState } from './audit-filters'

export interface AuditFiltersProps {
  value: AuditFiltersState
  onChange: (next: AuditFiltersState) => void
  options: AuditFilterOptions | undefined
  onExport: () => void
  onVerify: () => void
  busy?: boolean
}

/**
 * Selects and the checkbox apply at once. The search box and the two dates keep a draft and apply on
 * Enter or the Apply button; any applied change also applies the drafts, so what is shown is what is used.
 */
export function AuditFilters({ value, onChange, options, onExport, onVerify, busy = false }: AuditFiltersProps) {
  const { t } = useTranslation()
  const id = useId()
  const [searchDraft, setSearchDraft] = useState(value.search)
  const [fromDraft, setFromDraft] = useState(value.from)
  const [toDraft, setToDraft] = useState(value.to)

  // Follow the applied filters when they change from outside (browser Back, reset, a shared link).
  const appliedKey = `${value.search}|${value.from}|${value.to}`
  const [prevKey, setPrevKey] = useState(appliedKey)
  if (appliedKey !== prevKey) {
    setPrevKey(appliedKey)
    setSearchDraft(value.search)
    setFromDraft(value.from)
    setToDraft(value.to)
  }

  const apply = (patch: Partial<AuditFiltersState> = {}) =>
    onChange({ ...value, search: searchDraft, from: fromDraft, to: toDraft, ...patch })

  return (
    <Card className="p-4">
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          apply()
        }}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label={t('admin.audit.filter.actor')} htmlFor={`${id}-actor`}>
            <Select
              id={`${id}-actor`}
              value={value.actorUserId}
              onValueChange={(v) => apply({ actorUserId: v })}
              options={[
                { value: '', label: t('admin.audit.filter.actorAll') },
                ...(options?.actors ?? []).map((a) => ({ value: a.id, label: a.name })),
              ]}
            />
          </Field>
          <Field label={t('admin.audit.filter.outlet')} htmlFor={`${id}-outlet`}>
            <Select
              id={`${id}-outlet`}
              value={value.outletId}
              onValueChange={(v) => apply({ outletId: v })}
              options={[
                { value: '', label: t('admin.audit.filter.outletAll') },
                ...(options?.outlets ?? []).map((o) => ({
                  value: o.id,
                  label: outletOptionLabel(t, o.name, o.isActive),
                })),
              ]}
            />
          </Field>
          <Field label={t('admin.audit.filter.group')} htmlFor={`${id}-group`}>
            <Select
              id={`${id}-group`}
              value={value.group}
              onValueChange={(v) => apply({ group: v })}
              options={[
                { value: '', label: t('admin.audit.filter.groupAll') },
                ...AUDIT_GROUPS.map((g) => ({ value: g, label: t(`admin.audit.group.${g}`) })),
              ]}
            />
          </Field>
          <Field label={t('admin.audit.filter.from')} htmlFor={`${id}-from`}>
            <DateInput id={`${id}-from`} value={fromDraft} onChange={setFromDraft} />
          </Field>
          <Field label={t('admin.audit.filter.to')} htmlFor={`${id}-to`}>
            <DateInput id={`${id}-to`} value={toDraft} onChange={setToDraft} />
          </Field>
          <Field label={t('admin.audit.filter.search')} htmlFor={`${id}-search`}>
            <Input
              id={`${id}-search`}
              type="search"
              value={searchDraft}
              placeholder={t('admin.audit.filter.searchPlaceholder')}
              onChange={(e) => setSearchDraft(e.target.value)}
            />
          </Field>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
          <Checkbox
            label={t('admin.audit.filter.riskOnly')}
            checked={value.riskOnly}
            onCheckedChange={(checked) => apply({ riskOnly: checked })}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" size="md">
              {t('admin.audit.filter.apply')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="md"
              onClick={() => {
                setSearchDraft('')
                setFromDraft('')
                setToDraft('')
                onChange(EMPTY_AUDIT_FILTERS)
              }}
            >
              {t('admin.audit.filter.reset')}
            </Button>
            <Button type="button" variant="secondary" size="md" loading={busy} onClick={onVerify}>
              {t('admin.audit.verifyChainButton')}
            </Button>
            <ExportCsvButton onClick={onExport} />
          </div>
        </div>
      </form>
    </Card>
  )
}
