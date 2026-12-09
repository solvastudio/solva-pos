import { createFileRoute } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { DevicesTab } from '~/components/admin/devices/DevicesTab'
import { RegistersTab } from '~/components/admin/users/RegistersTab'
import { RolesTab } from '~/components/admin/users/RolesTab'
import { UsersTab } from '~/components/admin/users/UsersTab'
import {
  USERS_TAB_IDS,
  USERS_TAB_RULES,
  USERS_TAB_TITLE_KEYS,
  type UsersTabId,
} from '~/components/admin/users/users-tabs'
import { Tabs, type TabItem } from '~/components/ui'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useUrlTab } from '~/hooks/use-url-tab'
import { canonicalSearchGuard } from '~/lib/admin-nav/canonical-search'
import { adminGuard } from '~/lib/admin-nav/guard'
import { tabSearchShape } from '~/lib/admin-nav/tabs'
import {
  devicesQueryOptions,
  membersQueryOptions,
  outletsQueryOptions,
  pendingInvitesQueryOptions,
  registersQueryOptions,
  rolesQueryOptions,
} from '~/queries/identity.queries'

const usersSearchSchema = z.object(tabSearchShape(USERS_TAB_IDS))

// `users` is the default tab, so `?tab=users` is not written to the URL.
const canonicalUsersSearch = canonicalSearchGuard({ tab: 'users' })

export const Route = createFileRoute('/$tenant/admin/_authed/users')({
  validateSearch: usersSearchSchema,
  staticData: { tabTitleKeys: USERS_TAB_TITLE_KEYS },
  beforeLoad: (ctx) => {
    adminGuard('users')(ctx)
    canonicalUsersSearch(ctx)
  },
  loader: async ({ params, context }) => {
    const tasks: Promise<unknown>[] = [
      context.queryClient.ensureQueryData(membersQueryOptions(params.tenant)),
      context.queryClient.ensureQueryData(rolesQueryOptions(params.tenant)),
      context.queryClient.ensureQueryData(outletsQueryOptions(params.tenant)),
      context.queryClient.ensureQueryData(registersQueryOptions(params.tenant)),
      context.queryClient.ensureQueryData(devicesQueryOptions(params.tenant)),
    ]
    if (context.session?.permissions.includes('user.invite')) {
      tasks.push(context.queryClient.ensureQueryData(pendingInvitesQueryOptions(params.tenant)))
    }
    await Promise.all(tasks)
  },
  component: AdminUsersPage,
})

function AdminUsersPage() {
  const { t } = useTranslation()
  const { slug, name } = useCurrentTenant()
  const { session } = Route.useRouteContext()
  const { tab } = Route.useSearch()
  const navigate = Route.useNavigate()
  const { activeTab, setActiveTab } = useUrlTab<UsersTabId>({
    rules: USERS_TAB_RULES,
    requested: tab,
    onNavigate: (next) => {
      void navigate({ search: (prev) => ({ ...prev, tab: next }) })
    },
  })
  const permissions = session?.permissions ?? []
  const canEditRoles = session?.outletIds === null && permissions.includes('role.manage')

  const tabItems: readonly TabItem[] = [
    {
      value: 'users',
      label: t('admin.users.tabUsers'),
      content: (
        <div className="mt-2 sm:mt-4">
          <UsersTab
            tenantSlug={slug}
            tenantName={name}
            permissions={permissions}
            actorOutletIds={session ? session.outletIds : []}
            actorDiscountLimitPct={session?.discountLimitPct ?? 0}
          />
        </div>
      ),
    },
    {
      value: 'roles',
      label: t('admin.users.tabRoles'),
      content: (
        <div className="mt-2 sm:mt-4">
          <RolesTab
            tenantSlug={slug}
            canEditRoles={canEditRoles}
            actorPermissions={permissions}
            actorDiscountLimitPct={session?.discountLimitPct ?? 0}
            businessType={session?.businessType}
          />
        </div>
      ),
    },
    {
      value: 'registers',
      label: t('admin.users.tabRegisters'),
      content: (
        <div className="mt-2 sm:mt-4">
          <RegistersTab tenantSlug={slug} businessType={session?.businessType} />
        </div>
      ),
    },
    {
      value: 'devices',
      label: t('admin.users.tabDevices'),
      content: (
        <div className="mt-2 sm:mt-4">
          <DevicesTab tenantSlug={slug} />
        </div>
      ),
    },
  ]

  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      <h1 className="text-h1 font-semibold text-ink">{t('admin.users.title')}</h1>
      <Tabs
        items={tabItems}
        value={activeTab ?? 'users'}
        onValueChange={setActiveTab}
        size="md"
        ariaLabel={t('admin.users.tabsLabel')}
      />
    </div>
  )
}
