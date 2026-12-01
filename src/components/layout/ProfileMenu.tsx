import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { CircleUser, EllipsisVertical, LogOut } from '~/components/ui/icons'
import { cn } from '~/lib/cn'
import { tenantHref } from '~/lib/tenancy/tenant-href'
import { SpaLink } from './SpaLink'
import { getInitials } from './TenantBadge'
import { useAdminSignOut } from './use-admin-sign-out'

export interface ProfileMenuProps {
  displayName: string
  /** Role codes shown as a caption (data, not UI text); nothing is shown when empty. */
  roles: readonly string[]
  slug: string
  /** `full` shows name and role next to the avatar; `rail` shows the avatar only. */
  variant: 'full' | 'rail'
}

const ITEM_CLASS =
  'flex w-full cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-body text-ink outline-none data-[highlighted]:bg-surface-hover data-[disabled]:cursor-not-allowed data-[disabled]:text-ink-disabled'

export function ProfileMenu({ displayName, roles, slug, variant }: ProfileMenuProps) {
  const { t } = useTranslation()
  const { signingOut, signOut } = useAdminSignOut(slug)
  const rail = variant === 'rail'
  const caption = roles.join(', ')

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label={t('admin.shell.profileMenu', { name: displayName })}
          className={cn(
            'flex w-full items-center rounded-control text-left transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
            rail ? 'justify-center p-2' : 'gap-2.5 p-2',
          )}
        >
          <span
            aria-hidden="true"
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-700 text-label font-semibold text-on-action select-none"
          >
            {getInitials(displayName)}
          </span>
          {rail ? null : (
            <>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-label font-semibold text-ink">
                  {displayName}
                </span>
                {caption ? (
                  <span className="block truncate text-caption text-ink-muted">{caption}</span>
                ) : null}
              </span>
              <EllipsisVertical className="size-5 shrink-0 text-ink-soft" aria-hidden="true" />
            </>
          )}
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="top"
          align="start"
          sideOffset={8}
          className="z-dropdown min-w-48 rounded-lg border border-line bg-surface p-1 shadow-popover"
        >
          <DropdownMenu.Item asChild>
            <SpaLink href={tenantHref(slug, '/admin/account')} className={ITEM_CLASS}>
              <CircleUser className="size-4" aria-hidden="true" />
              {t('admin.nav.account')}
            </SpaLink>
          </DropdownMenu.Item>
          <DropdownMenu.Item
            disabled={signingOut}
            onSelect={() => void signOut()}
            className={ITEM_CLASS}
          >
            <LogOut className="size-4" aria-hidden="true" />
            {t('account.signOut')}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
