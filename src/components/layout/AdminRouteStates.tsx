import { useRouter, useRouterState, type ErrorComponentProps } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { buttonVariants, Button } from '~/components/ui/Button'
import { ErrorCodeBlock } from '~/components/ui/ErrorCodeBlock'
import { Compass, TriangleAlert } from '~/components/ui/icons'
import { Skeleton } from '~/components/ui/Skeleton'
import { parseNavCollapsed } from '~/lib/admin-nav/collapse-cookie'
import { newLocalRef } from '~/lib/client-errors/local-ref'
import { logClientError } from '~/lib/client-errors/report-schema'
import { cn } from '~/lib/cn'
import { TenantLink } from './TenantLink'

/** `/<slug>/admin/...` pages that render inside the shell (the login page is outside it). */
const ADMIN_SHELL_PATH = /^\/[^/]+\/admin(?:\/|$)/
const ADMIN_LOGIN_PATH = /^\/[^/]+\/admin\/login\/?$/

function useIsAdminShellPage(): boolean {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  return ADMIN_SHELL_PATH.test(pathname) && !ADMIN_LOGIN_PATH.test(pathname)
}

/**
 * Skeleton shown while an admin page loads for longer than the router's pending threshold.
 * It renders nothing outside the admin shell so POS and public routes keep their own behaviour.
 */
export function AdminPendingView() {
  if (!useIsAdminShellPage()) return null

  // Only the first block keeps its label, so screen readers hear "loading" once.
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <Skeleton className="h-9 w-64" />
      <div className="flex flex-col gap-3">
        <Skeleton className="h-12 w-full" label="" />
        <Skeleton className="h-12 w-full" label="" />
        <Skeleton className="h-12 w-full" label="" />
        <Skeleton className="h-12 w-full" label="" />
      </div>
    </div>
  )
}

/**
 * Pending view for the routes above `AdminShell`: the shell is not mounted while they load, so this
 * draws a skeleton of its frame (header, sidebar, padded content) around the page skeleton.
 */
export function AdminShellPendingView() {
  if (!useIsAdminShellPage()) return null
  const collapsed = typeof document !== 'undefined' && parseNavCollapsed(document.cookie)

  return (
    <div className="min-h-screen bg-app">
      <div className="flex h-16 items-center justify-between border-b border-line bg-surface px-4 md:px-6">
        <Skeleton className="h-6 w-40" label="" />
        <Skeleton className="hidden h-9 w-24 sm:block" label="" />
      </div>
      <div
        className={cn(
          'fixed top-16 bottom-0 left-0 hidden w-rail flex-col border-r border-line bg-surface md:flex',
          !collapsed && 'lg:w-sidebar',
        )}
      >
        <div className="border-b border-line p-3">
          <Skeleton className="h-10 w-full" label="" />
        </div>
        <div className="flex flex-col gap-3 p-3">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-9 w-full" label="" />
          ))}
        </div>
      </div>
      <div className={cn('md:pl-rail', !collapsed && 'lg:pl-sidebar')}>
        <div className="p-4 md:p-6">
          <div className="mx-auto w-full max-w-screen-xl">
            <AdminPendingView />
          </div>
        </div>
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
