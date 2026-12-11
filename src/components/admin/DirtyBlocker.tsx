import { useBlocker } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { Button, Dialog } from '~/components/ui'

export interface DirtyBlockerProps {
  /** True while the page holds changes that were not saved; blocks leaving the page. */
  dirty: boolean
  /**
   * True while a change inside the same page (same pathname, for example another tab) would lose
   * changes. Defaults to `dirty`.
   */
  dirtyWithinPage?: boolean
}

/**
 * Blocks in-app navigation and tab close/refresh while `dirty`, asking the member to confirm.
 * A deliberate navigation after a successful save must pass `ignoreBlocker: true` to `navigate`.
 */
export function DirtyBlocker({ dirty, dirtyWithinPage }: DirtyBlockerProps) {
  const { t } = useTranslation()
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) =>
      current.pathname === next.pathname ? (dirtyWithinPage ?? dirty) : dirty,
    withResolver: true,
    enableBeforeUnload: () => dirty,
  })

  return (
    <Dialog
      open={blocker.status === 'blocked'}
      onOpenChange={(open) => {
        if (!open) blocker.reset?.()
      }}
      title={t('admin.unsaved.title')}
      description={t('admin.unsaved.body')}
      size="md"
      alert
      footer={
        <>
          {/* The safe choice takes the initial focus (DESIGN confirmation level L2). */}
          <Button type="button" variant="secondary" autoFocus onClick={() => blocker.reset?.()}>
            {t('admin.unsaved.stay')}
          </Button>
          <Button type="button" variant="danger" onClick={() => blocker.proceed?.()}>
            {t('admin.unsaved.discard')}
          </Button>
        </>
      }
    />
  )
}
