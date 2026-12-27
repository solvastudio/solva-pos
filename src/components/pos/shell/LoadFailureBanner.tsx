import { useRouterState } from '@tanstack/react-router'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useStore } from 'zustand'
import { Button } from '~/components/ui/Button'
import { ErrorCodeBlock } from '~/components/ui/ErrorCodeBlock'
import { loadFailureStore } from '~/pos/state/load-failure'

export function LoadFailureBanner() {
  const { t } = useTranslation()
  const refLocal = useStore(loadFailureStore, (s) => s.refLocal)
  const pathname = useRouterState({ select: (s) => s.location.pathname })

  // A failure belongs to the screen it happened on.
  useEffect(() => () => loadFailureStore.setState({ refLocal: null }), [pathname])

  if (!refLocal) return null
  return (
    <div
      role="alert"
      className="fixed inset-x-4 bottom-36 z-50 mx-auto flex max-w-lg flex-col gap-3 rounded-lg border border-danger-line bg-danger-soft p-4 text-body text-danger-ink shadow-card wide:bottom-4"
    >
      <p>{t('pos.system.loadFailed')}</p>
      <ErrorCodeBlock code="APP_ERROR" refId={refLocal} local />
      <Button type="button" variant="primary" onClick={() => window.location.reload()}>
        {t('common.retry')}
      </Button>
    </div>
  )
}
