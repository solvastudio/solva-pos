import type { TabRule } from '~/lib/admin-nav/tabs'

export const USERS_TAB_IDS = ['users', 'roles', 'registers', 'devices'] as const

export type UsersTabId = (typeof USERS_TAB_IDS)[number]

export const USERS_TAB_TITLE_KEYS: Readonly<Record<UsersTabId, string>> = {
  users: 'admin.users.tabUsers',
  roles: 'admin.users.tabRoles',
  registers: 'admin.users.tabRegisters',
  devices: 'admin.users.tabDevices',
}

/** Every tab uses the page permission, so all four are always allowed and applicable. */
export const USERS_TAB_RULES: readonly TabRule<UsersTabId>[] = USERS_TAB_IDS.map((id) => ({ id }))
