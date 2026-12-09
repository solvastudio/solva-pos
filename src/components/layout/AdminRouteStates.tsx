import { useRouter, useRouterState, type ErrorComponentProps } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { buttonVariants, Button } from '~/components/ui/Button'
import { ErrorCodeBlock } from '~/components/ui/ErrorCodeBlock'
import { Compass, TriangleAlert } from '~/components/ui/icons'
import { Skeleton } from '~/components/ui/Skeleton'
import { newLocalRef } from '~/lib/client-errors/local-ref'
import { logClientError } from '~/lib/client-errors/report-schema'
import { TenantLink } from './TenantLink'

/** `/<slug>/admin/...` pages that render inside the shell (the login page is outside it). */
const ADMIN_SHELL_PATH = /^\/[^/]+\/admin(?:\/|$)/
const ADMIN_LOGIN_PATH = /^\/[^/]+\/admin\/login\/?$/

/**
 * Skeleton shown while an admin page loads for longer than the router's pending threshold.
 * It renders nothing outside the admin shell so POS and public routes keep their own behaviour.
 */
export function AdminPendingView() {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  if (!ADMIN_SHELL_PATH.test(pathname) || ADMIN_LOGIN_PATH.test(pathname)) return null

  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <Skeleton className="h-9 w-64" />
      <div className="flex flex-col gap-3">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    </div>
  )
}

/** Shown inside the admin shell when a page loader throws `notFound()`. */
export function AdminNotFoundView() {
  const { t } = useTranslation()

  return (
    <section
      aria-labelledby="admin-not-found-title"
      className="mx-auto my-6 w-full max-w-dialog-md rounded-card border border-line bg-surface p-6 shadow-card"
    >
      <div className="flex flex-col items-start gap-4">
        <div className="inline-flex size-12 items-center justify-center rounded-full bg-surface-sunken text-ink-muted">
          <Compass className="size-6" aria-hidden="true" />
        </div>
        <div>
          <h1 id="admin-not-found-title" className="text-h2 font-semibold text-ink">
            {t('sys.notFound.title')}
          </h1>
          <p className="mt-1.5 text-body text-ink-soft">{t('sys.notFound.body')}</p>
        </div>
        <TenantLink to="/$tenant/admin" className={buttonVariants({ variant: 'primary', size: 'lg' })}>
          {t('admin.forbidden.backToDashboard')}
        </TenantLink>
      </div>
    </section>
  )
}

/** Shown inside the admin shell when a page loader or render throws. */
export function AdminErrorView({ error, reset }: ErrorComponentProps) {
  const { t } = useTranslation()
  const router = useRouter()
  const [refLocal] = useState(() => newLocalRef())

  useEffect(() => {
    const err = error instanceof Error ? error : null
    logClientError({
      refLocal,
      code: 'APP_ERROR',
      route: window.location.pathname,
      stack: err ? (err.stack ?? err.message) : String(error),
      ctx: { area: 'admin-route', errorName: err?.name ?? 'UnknownError' },
    })
  }, [error, refLocal])

  function retry() {
    reset()
    void router.invalidate()
  }

  return (
    <section
      role="alert"
      className="mx-auto my-6 w-full max-w-dialog-md rounded-card border border-line bg-surface p-6 shadow-card"
    >
      <div className="flex flex-col items-start gap-4">
        <div className="inline-flex size-12 items-center justify-center rounded-full bg-danger-soft text-danger-ink">
          <TriangleAlert className="size-8" aria-hidden="true" />
        </div>
        <div>
          <h1 className="text-h2 font-semibold text-ink">{t('error.boundary.title')}</h1>
          <p className="mt-1.5 text-body text-ink-soft">{t('error.APP_ERROR.action')}</p>
        </div>
        <ErrorCodeBlock code="APP_ERROR" refId={refLocal} local className="w-full" />
        <Button type="button" variant="primary" size="lg" onClick={retry}>
          {t('error.boundary.retry')}
        </Button>
      </div>
    </section>
  )
}
