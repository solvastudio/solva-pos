import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExportCsvButton } from '~/components/admin/ExportCsvButton'
import { Button, Card, Checkbox, Field, Input, Select } from '~/components/ui'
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

export function AuditFilters({ value, onChange, options, onExport, onVerify, busy = false }: AuditFiltersProps) {
  const { t } = useTranslation()
  const id = useId()
  const [searchText, setSearchText] = useState(value.search)

  useEffect(() => {
    if (searchText === value.search) return
    const handle = setTimeout(() => onChange({ ...value, search: searchText }), 300)
    return () => clearTimeout(handle)
  }, [searchText, value, onChange])

  useEffect(() => {
    setSearchText(value.search)
  }, [value.search])

  return (
    <Card className="p-4">
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label={t('admin.audit.filter.actor')} htmlFor={`${id}-actor`}>
            <Select
              id={`${id}-actor`}
              value={value.actorUserId}
              onValueChange={(v) => onChange({ ...value, actorUserId: v })}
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
              onValueChange={(v) => onChange({ ...value, outletId: v })}
              options={[
                { value: '', label: t('admin.audit.filter.outletAll') },
                ...(options?.outlets ?? []).map((o) => ({ value: o.id, label: o.name })),
              ]}
            />
          </Field>
          <Field label={t('admin.audit.filter.group')} htmlFor={`${id}-group`}>
            <Select
              id={`${id}-group`}
              value={value.group}
              onValueChange={(v) => onChange({ ...value, group: v })}
              options={[
                { value: '', label: t('admin.audit.filter.groupAll') },
                ...AUDIT_GROUPS.map((g) => ({ value: g, label: t(`admin.audit.group.${g}`) })),
              ]}
            />
          </Field>
          <Field label={t('admin.audit.filter.from')} htmlFor={`${id}-from`}>
            <Input
              id={`${id}-from`}
              type="date"
              value={value.from}
              onChange={(e) => onChange({ ...value, from: e.target.value })}
            />
          </Field>
          <Field label={t('admin.audit.filter.to')} htmlFor={`${id}-to`}>
            <Input
              id={`${id}-to`}
              type="date"
              value={value.to}
              onChange={(e) => onChange({ ...value, to: e.target.value })}
            />
          </Field>
          <Field label={t('admin.audit.filter.search')} htmlFor={`${id}-search`}>
            <Input
              id={`${id}-search`}
              type="search"
              value={searchText}
              placeholder={t('admin.audit.filter.searchPlaceholder')}
              onChange={(e) => setSearchText(e.target.value)}
            />
          </Field>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
          <Checkbox
            label={t('admin.audit.filter.riskOnly')}
            checked={value.riskOnly}
            onCheckedChange={(checked) => onChange({ ...value, riskOnly: checked })}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              size="md"
              onClick={() => {
                setSearchText('')
                onChange(EMPTY_AUDIT_FILTERS)
              }}
            >
              {t('admin.audit.filter.reset')}
            </Button>
            <Button variant="secondary" size="md" loading={busy} onClick={onVerify}>
              {t('admin.audit.verifyChainButton')}
            </Button>
            <ExportCsvButton onClick={onExport} />
          </div>
        </div>
      </div>
    </Card>
  )
}
