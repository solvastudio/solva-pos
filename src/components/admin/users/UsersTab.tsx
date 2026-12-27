import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import { DataTable, Info, Users, useToast } from '~/components/ui'
import { cancelInviteFn, reissueInviteFn } from '~/functions/identity/members.fn'
import { formatDateTime } from '~/lib/kernel'
import { tenantHref } from '~/lib/tenancy/tenant-href'
import { roleExceedsActor } from '~/modules/identity/shared'
import type { MemberDirectoryView, PermissionCode } from '~/modules/identity/shared'
import {
  membersQueryOptions,
  outletsQueryOptions,
  pendingInvitesQueryOptions,
  rolesQueryOptions,
} from '~/queries/identity.queries'
import { qk } from '~/queries/keys'
import { EditMemberAccessDialog } from './EditMemberAccessDialog'
import { InviteMemberDialog } from './InviteMemberDialog'
import { MemberRemoveDialog } from './MemberRemoveDialog'
import { MemberResetDialog } from './MemberResetDialog'
import { IssuedCodeDialog, type IssuedCode } from './IssuedCodeDialog'
import { memberColumns } from './member-columns'
import { FILTER_ALL, MemberFilterBar } from './MemberFilterBar'
import { MemberRowActions, type MemberActionKind } from './MemberRowActions'
import { PendingInvitesSection } from './PendingInvitesSection'
import { DeletePinDialog } from './DeletePinDialog'

export interface UsersTabProps {
  tenantSlug: string
  tenantName: string
  permissions: readonly PermissionCode[]
  actorOutletIds: readonly string[] | null
  /** Highest discount limit of the signed-in member; when set, roles above it are not assignable. */
  actorDiscountLimitPct?: number
}

export function UsersTab({
  tenantSlug,
  tenantName,
  permissions,
  actorOutletIds,
  actorDiscountLimitPct,
}: UsersTabProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()
  const permSet = useMemo(() => new Set(permissions), [permissions])
  // Undefined limit means "unknown": do not filter (tests and callers that do not pass it).
  const isRoleAssignable = useMemo(
    () =>
      actorDiscountLimitPct === undefined
        ? undefined
        : (r: { permissions: readonly string[]; discountLimitPct: number }) =>
            !roleExceedsActor(r, { permissions: permSet, discountLimitPct: actorDiscountLimitPct }),
    [actorDiscountLimitPct, permSet],
  )
  const canInvite = permSet.has('user.invite')
  const canReset = permSet.has('user.reset_password')
  const canRemove = permSet.has('user.remove')
  const canViewAudit = permSet.has('audit.view')
  const canViewAuditSensitive = permSet.has('audit.view_sensitive')
  const canTenantWide = actorOutletIds === null

  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState(FILTER_ALL)
  const [outletFilter, setOutletFilter] = useState(FILTER_ALL)

  const filterParams = useMemo(
    () => ({
      search: search.trim() || undefined,
      roleId: roleFilter === FILTER_ALL ? undefined : roleFilter,
      outletId: outletFilter === FILTER_ALL ? undefined : outletFilter,
    }),
    [outletFilter, roleFilter, search],
  )

  const { data: members = [], isLoading: membersLoading } = useQuery(
    membersQueryOptions(tenantSlug, filterParams),
  )
  const { data: roles = [] } = useQuery(rolesQueryOptions(tenantSlug))
  const { data: outlets = [] } = useQuery(outletsQueryOptions(tenantSlug))
  const { data: pendingInvites = [] } = useQuery({
    ...pendingInvitesQueryOptions(tenantSlug),
    enabled: canInvite,
  })

  const roleNameById = useMemo(
    () => new Map(roles.map((r) => [r.id, r.name])),
    [roles],
  )

  const [codeModal, setCodeModal] = useState<IssuedCode | null>(null)

  const [inviteOpen, setInviteOpen] = useState(false)
  const [inviteSession, setInviteSession] = useState(0)

  const [action, setAction] = useState<{
    kind: MemberActionKind
    member: MemberDirectoryView
  } | null>(null)
  const closeAction = () => setAction(null)

  const originPrefix = typeof window !== 'undefined' ? window.location.origin : ''
  const { locale: localeForDate } = useLang()

  function invalidateMemberQueries() {
    void queryClient.invalidateQueries({ queryKey: ['identity', tenantSlug, 'members'] })
    void queryClient.invalidateQueries({ queryKey: ['identity', tenantSlug, 'role-members'] })
    void queryClient.invalidateQueries({ queryKey: qk.roles(tenantSlug) })
    void queryClient.invalidateQueries({ queryKey: qk.pendingInvites(tenantSlug) })
  }

  /** Opens the one-time code dialog for an invite or reset code. */
  function showCode(
    kind: 'invite' | 'reset',
    title: string,
    path: '/join' | '/reset',
    res: { code: string; expiresAt: string },
  ) {
    setCodeModal({
      kind,
      title,
      code: res.code,
      url: `${originPrefix}${tenantHref(tenantSlug, path)}`,
      expiryNotice: t(
        kind === 'invite' ? 'admin.users.invite.expiryNotice' : 'admin.users.reset.expiryNotice',
        { expiry: formatDateTime(res.expiresAt, 'Asia/Jakarta', localeForDate) },
      ),
    })
  }

  const reissueMutation = useMutation({
    retry: 0,
    mutationFn: (appUserId: string) => reissueInviteFn({ data: { appUserId } }),
    onSuccess: (res) => {
      invalidateMemberQueries()
      showCode('invite', t('admin.users.pending.reissuedTitle'), '/join', res)
    },
    onError: () => {
      toast.show({ tone: 'danger', message: t('admin.users.failed') })
    },
  })

  const cancelInviteMutation = useMutation({
    retry: 0,
    mutationFn: (appUserId: string) => cancelInviteFn({ data: { appUserId } }),
    onSuccess: () => {
      invalidateMemberQueries()
      toast.show({ tone: 'success', message: t('admin.users.saved') })
    },
    onError: () => {
      toast.show({ tone: 'danger', message: t('admin.users.failed') })
    },
  })

  function openInviteDialog() {
    setInviteSession((n) => n + 1)
    setInviteOpen(true)
  }

  function handleInviteCreated(res: { code: string; expiresAt: string }) {
    invalidateMemberQueries()
    setInviteOpen(false)
    showCode('invite', t('admin.users.invite.codeTitle'), '/join', res)
  }

  const renderMemberActions = (row: MemberDirectoryView) => (
    <MemberRowActions
      row={row}
      tenantName={tenantName}
      canInvite={canInvite}
      canReset={canReset}
      canRemove={canRemove}
      canViewAudit={canViewAudit}
      canViewAuditSensitive={canViewAuditSensitive}
      onAction={(kind, member) => setAction({ kind, member })}
      onCancelInvite={(appUserId) => cancelInviteMutation.mutate(appUserId)}
    />
  )

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-4">
        <MemberFilterBar
          search={search}
          onSearchChange={setSearch}
          roleFilter={roleFilter}
          onRoleFilterChange={setRoleFilter}
          outletFilter={outletFilter}
          onOutletFilterChange={setOutletFilter}
          roles={roles}
          outlets={outlets}
          onInvite={canInvite ? openInviteDialog : undefined}
        />

        {canTenantWide ? null : (
          <div className="flex items-start gap-2 rounded-control border border-info-line bg-info-soft p-3 text-body-sm text-info-ink">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{t('admin.users.scopeHint')}</span>
          </div>
        )}

        <DataTable
          caption={t('admin.users.tabUsers')}
          columns={memberColumns(t, renderMemberActions)}
          rows={members}
          loading={membersLoading}
          getRowKey={(r) => r.appUserId}
          emptyIcon={<Users className="size-8" aria-hidden="true" />}
          emptyTitle={t('admin.users.emptyTitle')}
          emptyDescription={t('admin.users.emptyDesc')}
          mobileActions={renderMemberActions}
        />
      </section>

      {canInvite ? (
        <PendingInvitesSection
          invites={pendingInvites}
          roleNameById={roleNameById}
          reissuing={reissueMutation.isPending}
          canceling={cancelInviteMutation.isPending}
          onReissue={(inviteId) => reissueMutation.mutate(inviteId)}
          onCancel={(inviteId) => cancelInviteMutation.mutate(inviteId)}
        />
      ) : null}

      <InviteMemberDialog
        key={inviteSession}
        open={inviteOpen}
        onOpenChange={setInviteOpen}
        roles={roles}
        outlets={outlets}
        canTenantWide={canTenantWide}
        isRoleAssignable={isRoleAssignable}
        onCreated={handleInviteCreated}
      />

      {action?.kind === 'edit' ? (
        <EditMemberAccessDialog
          key={action.member.appUserId}
          member={action.member}
          roles={roles}
          outlets={outlets}
          canTenantWide={canTenantWide}
          isRoleAssignable={isRoleAssignable}
          onClose={closeAction}
          onSaved={() => {
            invalidateMemberQueries()
            toast.show({ tone: 'success', message: t('admin.users.saved') })
            closeAction()
          }}
        />
      ) : null}

      {action?.kind === 'reset' ? (
        <MemberResetDialog
          key={action.member.appUserId}
          target={action.member}
          onClose={closeAction}
          onIssued={(res) => showCode('reset', t('admin.users.reset.resultTitle'), '/reset', res)}
        />
      ) : null}

      {action?.kind === 'remove' ? (
        <MemberRemoveDialog
          key={action.member.appUserId}
          target={action.member}
          tenantName={tenantName}
          onClose={closeAction}
          onRemoved={() => {
            invalidateMemberQueries()
            closeAction()
            toast.show({ tone: 'success', message: t('admin.users.saved') })
          }}
        />
      ) : null}

      {action?.kind === 'pin' ? (
        <DeletePinDialog
          target={action.member}
          onClose={closeAction}
          onDeleted={() => {
            invalidateMemberQueries()
            closeAction()
            toast.show({ tone: 'success', message: t('admin.users.saved') })
          }}
        />
      ) : null}

      {codeModal ? (
        <IssuedCodeDialog issued={codeModal} onClose={() => setCodeModal(null)} />
      ) : null}
    </div>
  )
}
