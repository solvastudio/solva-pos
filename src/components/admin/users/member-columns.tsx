import type { TFunction } from 'i18next'
import type { ReactNode } from 'react'
import { Chip, Lock, type DataTableColumn } from '~/components/ui'
import type { MemberDirectoryView } from '~/modules/identity/shared'

export function memberColumns(
  t: TFunction,
  renderActions: (row: MemberDirectoryView) => ReactNode,
): readonly DataTableColumn<MemberDirectoryView>[] {
  return [
    {
      id: 'name',
      header: t('admin.users.colName'),
      stickyFirst: true,
      sortValue: (row) => row.displayName,
      cell: (row) => (
        <div className="flex flex-col">
          <div className="flex flex-wrap items-center gap-2">
            <span>{row.displayName}</span>
            {row.membershipStatus === 'PENDING' ? (
              <Chip status="invite_pending" label={t('admin.users.pendingBadge')} size="sm" />
            ) : null}
          </div>
          {row.username ? <span className="text-body-sm text-ink-soft">{row.username}</span> : null}
        </div>
      ),
    },
    {
      id: 'email',
      header: t('admin.users.colEmail'),
      mobileSpan: 'full',
      cell: (row) => row.email ?? t('common.dash'),
    },
    {
      id: 'roles',
      header: t('admin.users.colRoles'),
      cell: (row) => {
        const uniqueRoles = Array.from(new Map(row.assignments.map((a) => [a.roleId, a.roleName])))
        return (
          <div className="flex flex-wrap gap-1">
            {uniqueRoles.map(([roleId, roleName]) => (
              <span
                key={roleId}
                className="inline-flex items-center rounded-md border border-line bg-surface-subtle px-2 py-0.5 text-label-sm font-medium text-ink"
              >
                {roleName}
              </span>
            ))}
          </div>
        )
      },
    },
    {
      id: 'outlets',
      header: t('admin.users.colOutlets'),
      cell: (row) => {
        const isAllOutlets = row.assignments.some((a) => a.outletId === null)
        const outletCodes = row.assignments
          .map((a) => a.outletCode ?? a.outletName)
          .filter(Boolean)
        const label = isAllOutlets
          ? t('admin.users.allOutlets')
          : outletCodes.join(', ') || t('common.dash')
        return (
          <span className={isAllOutlets || outletCodes.length <= 2 ? 'whitespace-nowrap' : undefined}>
            {label}
          </span>
        )
      },
    },
    {
      id: 'pin',
      header: t('admin.users.colPin'),
      cell: (row) => {
        if (row.membershipStatus !== 'ACTIVE') return t('common.dash')
        if (row.pinStatus === 'locked') {
          return (
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-body-sm font-medium text-danger-ink">
              <Lock className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{t('admin.users.pinStatus.locked')}</span>
            </span>
          )
        }
        return (
          <span className="whitespace-nowrap">
            {row.pinStatus === 'active'
              ? t('admin.users.pinStatus.active')
              : t('admin.users.pinStatus.unset')}
          </span>
        )
      },
    },
    {
      id: 'action',
      header: t('admin.users.colAction'),
      align: 'right',
      hideOnMobileCard: true,
      cell: renderActions,
    },
  ]
}
