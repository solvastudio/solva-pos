import { Dialog as RadixDialog } from 'radix-ui'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton } from '~/components/ui/IconButton'
import { X } from '~/components/ui/icons'
import { cn } from '~/lib/cn'

export interface NavDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Accessible name of the drawer dialog (already translated). */
  title: string
  id?: string
  children: ReactNode
  className?: string
}

/**
 * Left-edge navigation drawer (DESIGN CMP-13): 85% of the viewport, at most `max-w-drawer`.
 * Focus trap, Escape and outside `aria-hidden` come from the Radix dialog primitive.
 */
export function NavDrawer({ open, onOpenChange, title, id, children, className }: NavDrawerProps) {
  const { t } = useTranslation()

  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-modal-backdrop bg-scrim" />
        <RadixDialog.Content
          id={id}
          aria-describedby={undefined}
          className={cn(
            'fixed inset-y-0 left-0 z-modal flex w-[85%] max-w-drawer flex-col overflow-hidden rounded-r-modal border-r border-line bg-surface text-ink shadow-modal focus:outline-none',
            className,
          )}
        >
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
            <RadixDialog.Title className="text-h3 font-semibold text-ink">{title}</RadixDialog.Title>
            <IconButton
              label={t('common.close')}
              icon={<X className="size-5" aria-hidden="true" />}
              size="md"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">{children}</div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  )
}
