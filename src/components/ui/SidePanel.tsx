import { Dialog as RadixDialog } from 'radix-ui'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '~/lib/cn'
import { IconButton } from './IconButton'
import { X } from './icons'

export interface SidePanelProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children: ReactNode
  footer?: ReactNode
  className?: string
}

/**
 * Right-edge panel (bottom sheet below `md`) for read-only detail next to a table (DESIGN CMP-38).
 * Built on the same dialog primitive as `Dialog`, so focus trap, Esc and `inert` background match.
 */
export function SidePanel({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  className,
}: SidePanelProps) {
  const { t } = useTranslation()

  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-modal-backdrop bg-scrim" />
        <RadixDialog.Content
          className={cn(
            'fixed z-modal flex flex-col overflow-hidden border border-line bg-surface p-6 text-ink shadow-modal focus:outline-none',
            'inset-x-0 bottom-0 max-h-[90dvh] rounded-t-modal',
            'md:inset-x-auto md:inset-y-0 md:right-0 md:max-h-none md:w-full md:max-w-dialog-md md:rounded-none md:rounded-l-modal',
            className,
          )}
        >
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <RadixDialog.Title className="text-h2 font-semibold text-ink">
                {title}
              </RadixDialog.Title>
              {description ? (
                <RadixDialog.Description className="mt-1 text-body text-ink-soft">
                  {description}
                </RadixDialog.Description>
              ) : null}
            </div>
            <IconButton
              label={t('common.close')}
              icon={<X className="size-5" aria-hidden="true" />}
              size="md"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            />
          </div>

          <div className="-mx-1 mt-4 min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-1 pb-1">
            {children}
          </div>

          {footer ? (
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              {footer}
            </div>
          ) : null}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  )
}
