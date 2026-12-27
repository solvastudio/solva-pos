import { useMutation } from '@tanstack/react-query'
import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Button,
  Checkbox,
  CircleAlert,
  Dialog,
  Field,
  Input,
  Select,
  Switch,
} from '~/components/ui'
import { changeMemberRoleAndOutletsFn } from '~/functions/identity/members-admin.fn'
import { isValidUsername, OWNER_ROLE_CODE, type MemberDirectoryView } from '~/modules/identity/shared'

type RoleList = Awaited<ReturnType<typeof import('~/functions/identity/role.fn').listRolesWithPermissionsFn>>
type OutletList = Awaited<ReturnType<typeof import('~/functions/identity/org.fn').listOutletsFn>>

export interface EditMemberAccessDialogProps {
  member: MemberDirectoryView
  roles: RoleList
  outlets: OutletList
  canTenantWide: boolean
  isRoleAssignable?: (role: RoleList[number]) => boolean
  onClose: () => void
  onSaved: () => void
}

export function EditMemberAccessDialog({
  member,
  roles,
  outlets,
  canTenantWide,
  isRoleAssignable,
  onClose,
  onSaved,
}: EditMemberAccessDialogProps) {
  const { t } = useTranslation()
  const formIdPrefix = useId()
  const usernameId = `${formIdPrefix}-edit-username`
  const roleSelectId = `${formIdPrefix}-edit-role`
  const canAssign = (r: RoleList[number]) => !isRoleAssignable || isRoleAssignable(r)
  const defaultRoleId = (roles.find(canAssign) ?? roles[0])?.id ?? ''

  const wide = member.assignments.find((a) => a.outletId === null)
  const startsWide = Boolean(wide) && canTenantWide
  const [username, setUsername] = useState(member.username ?? '')
  const [usernameError, setUsernameError] = useState<string | null>(null)
  const [accessAllOutlets, setAccessAllOutlets] = useState(startsWide)
  // One role per member: start from the first existing assignment.
  const [accessRoleId, setAccessRoleId] = useState(member.assignments[0]?.roleId ?? defaultRoleId)
  const [accessOutletIds, setAccessOutletIds] = useState<readonly string[]>(() =>
    startsWide ? [] : member.assignments.flatMap((a) => (a.outletId ? [a.outletId] : [])),
  )
  const [accessOutletsError, setAccessOutletsError] = useState<string | null>(null)
  const [accessError, setAccessError] = useState<string | null>(null)

  const accessMutation = useMutation({
    retry: 0,
    mutationFn: async () => {
      const assignments = accessAllOutlets
        ? [{ outletId: null, roleId: accessRoleId }]
        : accessOutletIds.map((outletId) => ({ outletId, roleId: accessRoleId }))
      return changeMemberRoleAndOutletsFn({
        data: {
          appUserId: member.appUserId,
          username,
          assignments,
        },
      })
    },
    onSuccess: (res) => {
      if (!res.ok) {
        if (res.errorKey.startsWith('admin.users.username.')) {
          setUsernameError(t(res.errorKey as never))
          return
        }
        setAccessError(t(res.errorKey, { defaultValue: t('admin.users.failed') }))
        return
      }
      onSaved()
    },
    onError: () => {
      setAccessError(t('admin.users.failed'))
    },
  })

  function toggleEditOutlet(outletId: string, checked: boolean) {
    setAccessOutletIds((prev) =>
      checked ? Array.from(new Set([...prev, outletId])) : prev.filter((id) => id !== outletId),
    )
    if (checked) {
      setAccessOutletsError(null)
    }
  }

  function handleEditAccessSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setAccessError(null)
    setUsernameError(null)
    setAccessOutletsError(null)
    if (!username) {
      setUsernameError(t('validation.fieldRequired', { field: t('admin.users.invite.usernameLabel') }))
      return
    }
    if (!isValidUsername(username)) {
      setUsernameError(t('admin.users.username.invalid'))
      return
    }
    if (!accessAllOutlets && accessOutletIds.length === 0) {
      setAccessOutletsError(t('admin.users.editAccess.needOneOutlet'))
      return
    }
    accessMutation.mutate()
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => !next && onClose()}
      title={t('admin.users.editAccess.title', { name: member.displayName })}
      size="md"
    >
      <form onSubmit={handleEditAccessSubmit} className="flex flex-col gap-4">
        {accessError ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-control border border-danger-solid bg-danger-soft p-3 text-body-sm text-danger-ink"
          >
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{accessError}</span>
          </div>
        ) : null}

        {canTenantWide ? (
          <div className="rounded-control border border-line bg-surface-subtle px-3 py-1">
            <Switch
              label={t('admin.users.editAccess.scopeModeAll')}
              checked={accessAllOutlets}
              onCheckedChange={(checked) => {
                setAccessAllOutlets(checked)
                if (checked) setAccessOutletsError(null)
              }}
            />
          </div>
        ) : null}

        <Field
          label={t('admin.users.invite.usernameLabel')}
          hint={t('admin.users.invite.usernameHint')}
          htmlFor={usernameId}
          error={usernameError ?? undefined}
        >
          <Input
            id={usernameId}
            controlSize="md"
            autoComplete="off"
            autoCapitalize="none"
            maxLength={20}
            value={username}
            invalid={Boolean(usernameError)}
            onChange={(e) => {
              setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9]/g, ''))
              setUsernameError(null)
            }}
          />
        </Field>

        <Field label={t('admin.users.editAccess.roleLabel')} htmlFor={roleSelectId}>
          <Select
            id={roleSelectId}
            value={accessRoleId}
            onValueChange={setAccessRoleId}
            options={roles
              .filter((r) => canTenantWide || r.code !== OWNER_ROLE_CODE)
              .filter((r) => r.id === accessRoleId || canAssign(r))
              .map((r) => ({ value: r.id, label: r.name }))}
            size="md"
          />
        </Field>

        {accessAllOutlets ? null : (
          <div className="flex flex-col gap-3">
            <p className="text-label font-medium text-ink">
              {t('admin.users.editAccess.outletsLabel')}
            </p>
            {outlets.map((o) => (
              <div
                key={o.id}
                className={
                  accessOutletsError
                    ? 'flex flex-wrap items-center justify-between gap-3 rounded-control border-2 border-danger-solid p-3'
                    : 'flex flex-wrap items-center justify-between gap-3 rounded-control border border-line p-3'
                }
              >
                <Checkbox
                  label={`${o.code} · ${o.name}`}
                  checked={accessOutletIds.includes(o.id)}
                  onCheckedChange={(next) => toggleEditOutlet(o.id, next)}
                />
              </div>
            ))}
            {accessOutletsError ? (
              <p className="flex items-center gap-1.5 text-body-sm text-danger-ink">
                <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
                <span>{accessOutletsError}</span>
              </p>
            ) : null}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="secondary"
            size="md"
            onClick={onClose}
          >
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" size="md" loading={accessMutation.isPending}>
            {t('admin.users.editAccess.submit')}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
