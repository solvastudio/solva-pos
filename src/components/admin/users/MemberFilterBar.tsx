import { useTranslation } from 'react-i18next'
import { Button, Input, Plus, Search, Select } from '~/components/ui'

export const FILTER_ALL = '__ALL__'

export interface MemberFilterBarProps {
  search: string
  onSearchChange: (value: string) => void
  roleFilter: string
  onRoleFilterChange: (value: string) => void
  outletFilter: string
  onOutletFilterChange: (value: string) => void
  roles: readonly { id: string; name: string }[]
  outlets: readonly { id: string; code: string; name: string }[]
  /** Absent when the signed-in member may not invite. */
  onInvite?: () => void
}

export function MemberFilterBar({
  search,
  onSearchChange,
  roleFilter,
  onRoleFilterChange,
  outletFilter,
  onOutletFilterChange,
  roles,
  outlets,
  onInvite,
}: MemberFilterBarProps) {
  const { t } = useTranslation()

  const roleOptions = [
    { value: FILTER_ALL, label: t('admin.users.filterRoleAll') },
    ...roles.map((r) => ({ value: r.id, label: r.name })),
  ]

  const outletFilterOptions = [
    { value: FILTER_ALL, label: t('admin.users.filterOutletAll') },
    ...outlets.map((o) => ({ value: o.id, label: `${o.code} · ${o.name}` })),
  ]

  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="min-w-52 w-full flex-1">
        <Input
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={t('admin.users.searchPlaceholder')}
          aria-label={t('admin.users.searchPlaceholder')}
          controlSize="md"
          prefix={<Search className="size-4 text-ink-soft" aria-hidden="true" />}
        />
      </div>
      <div className="min-w-36 flex-1 sm:w-44 sm:flex-none">
        <Select
          value={roleFilter}
          onValueChange={onRoleFilterChange}
          options={roleOptions}
          ariaLabel={t('admin.users.filterRoleAll')}
          size="md"
        />
      </div>
      <div className="min-w-36 flex-1 sm:w-52 sm:flex-none">
        <Select
          value={outletFilter}
          onValueChange={onOutletFilterChange}
          options={outletFilterOptions}
          ariaLabel={t('admin.users.filterOutletAll')}
          size="md"
        />
      </div>
      {onInvite ? (
        <Button
          variant="primary"
          size="md"
          className="w-full sm:w-auto sm:ml-auto"
          leadingIcon={<Plus className="size-4" aria-hidden="true" />}
          onClick={onInvite}
        >
          {t('admin.users.inviteButton')}
        </Button>
      ) : null}
    </div>
  )
}
