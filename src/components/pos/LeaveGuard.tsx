import { useBlocker } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '~/components/ui/Button'
import { Dialog } from '~/components/ui/Dialog'

export interface LeaveGuardProps {
  /** True while leaving the screen would lose input. */
  when: boolean
  body: string
}

/** Forced moves (screen lock, device system page) are never held back. */
const FORCED_PATH = /\/pos\/(login|system)\/?$/

/** Set while a mounted guard holds input. */
let askFirst: ((leave: () => void) => void) | null = null

/**
 * For a button that ends the session before it navigates (switch staff): the router cannot tell it
 * apart from a screen lock, so it asks here before doing anything.
 */
export function leaveAfterConfirm(leave: () => void): void {
  if (askFirst) askFirst(leave)
  else leave()
}

export function LeaveGuard({ when, body }: LeaveGuardProps) {
  const { t } = useTranslation()
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) =>
      when && next.pathname !== current.pathname && !FORCED_PATH.test(next.pathname),
    enableBeforeUnload: () => when,
    withResolver: true,
  })
  const [pending, setPending] = useState<(() => void) | null>(null)

  useEffect(() => {
    if (!when) return
    const ask = (leave: () => void) => setPending(() => leave)
    askFirst = ask
    return () => {
      if (askFirst === ask) askFirst = null
    }
  }, [when])

  function stay() {
    setPending(null)
    blocker.reset?.()
  }

  function discard() {
    if (!pending) {
      blocker.proceed?.()
      return
    }
    setPending(null)
    pending()
  }

  return (
    <Dialog
      open={blocker.status === 'blocked' || pending !== null}
      onOpenChange={(open) => {
        if (!open) stay()
      }}
      title={t('pos.leave.title')}
      description={body}
      size="sm"
      alert
      footer={
        <>
          {/* The safe choice takes the initial focus (DESIGN confirmation level L2). */}
          <Button type="button" variant="secondary" autoFocus onClick={stay}>
            {t('pos.leave.stay')}
          </Button>
          <Button type="button" variant="danger" onClick={discard}>
            {t('pos.leave.discard')}
          </Button>
        </>
      }
    />
  )
}
