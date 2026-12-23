import { useTranslation } from 'react-i18next'
import { Button, IconButton, KeyRound, Tooltip, Trash2 } from '~/components/ui'
import type { MemberDirectoryView } from '~/modules/identity/shared'
import { AuditHistoryButton } from '../audit/AuditHistoryButton'

export type MemberActionKind = 'edit' | 'reset' | 'remove' | 'pin'

export interface MemberRowActionsProps {
  row: MemberDirectoryView
  tenantName: string
  canInvite: boolean
  canReset: boolean
  canRemove: boolean
  canViewAudit: boolean
  canViewAuditSensitive: boolean
  onAction: (kind: MemberActionKind, row: MemberDirectoryView) => void
  onCancelInvite: (appUserId: string) => void
}

export function MemberRowActions({
  row,
  tenantName,
  canInvite,
  canReset,
  canRemove,
  canViewAudit,
  canViewAuditSensitive,
  onAction,
  onCancelInvite,
}: MemberRowActionsProps) {
  const { t } = useTranslation()
  return (
    <div className="flex w-full flex-wrap items-center justify-between gap-2 whitespace-nowrap md:w-auto md:justify-end">
      <div className="flex flex-wrap items-center gap-1">
        {row.membershipStatus === 'PENDING' && canInvite ? (
          <Button
            variant="ghost"
            size="md"
            className="px-2.5"
            onClick={() => onCancelInvite(row.appUserId)}
          >
            {t('admin.users.actionCancelInvite')}
          </Button>
        ) : (
          <>
            <Tooltip
              content={
                row.pinStatus === 'unset'
                  ? t('admin.users.actionSetPin')
                  : t('admin.users.actionResetPin')
              }
            >
              <Button
                variant="ghost"
                size="md"
                className="px-2.5"
                onClick={() => onAction('pin', row)}
              >
                {row.pinStatus === 'unset'
                  ? t('admin.users.actionSetPinShort')
                  : t('admin.users.actionResetPinShort')}
              </Button>
            </Tooltip>
            <Tooltip content={t('admin.users.actionChangeAccess')}>
              <Button
                variant="ghost"
                size="md"
                className="px-2.5"
                onClick={() => onAction('edit', row)}
              >
                {t('admin.users.actionChangeAccessShort')}
              </Button>
            </Tooltip>
          </>
        )}
      </div>
      <div className="flex items-center gap-1">
        {row.membershipStatus !== 'PENDING' || !canInvite ? (
          <>
            {canReset ? (
              <Tooltip content={t('admin.users.actionReset')}>
                <IconButton
                  variant="ghost"
                  size="md"
                  label={t('admin.users.actionReset')}
                  icon={<KeyRound className="size-4" />}
                  onClick={() => onAction('reset', row)}
                />
              </Tooltip>
            ) : null}
            {canRemove ? (
              <Tooltip content={t('admin.users.actionRemove', { tenant: tenantName })}>
                <IconButton
                  variant="danger-ghost"
                  size="md"
                  label={t('admin.users.actionRemove', { tenant: tenantName })}
                  icon={<Trash2 className="size-4" />}
                  onClick={() => onAction('remove', row)}
                />
              </Tooltip>
            ) : null}
          </>
        ) : null}
        {canViewAudit ? (
          <AuditHistoryButton
            entityType="app_user"
            entityId={row.appUserId}
            canViewSensitive={canViewAuditSensitive}
          />
        ) : null}
      </div>
    </div>
  )
}
