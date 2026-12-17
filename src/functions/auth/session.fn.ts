import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { z } from 'zod'
import type { Locale } from '~/i18n/resolve-locale'
import { parseNavCollapsed } from '~/lib/admin-nav/collapse-cookie'
import { normalizeSlug } from '~/lib/kernel'
import { setAppUserPreferredLocale } from '~/modules/identity/public'
import type { BusinessType, PermissionCode } from '~/modules/identity/shared'
import { extractRequestTenantSlug, getAuthContext } from '~/server/auth/auth-context'
import { authMiddleware } from '~/server/auth/auth-middleware'
import { invalidSessionRef } from '~/server/auth/invalid-session'
import { publicErrorMiddleware } from '../middleware'

export interface AdminSessionView {
  tenantId: string
  tenantSlug: string
  /** Tenant business type (BR-TEN-013); decides which F&B pages and menus are offered. */
  businessType: BusinessType
  appUserId: string
  email: string
  displayName: string
  locale: Locale
  preferredLocale: Locale | null
  roleCodes: readonly string[]
  permissions: readonly PermissionCode[]
  outletIds: readonly string[] | null
  discountLimitPct: number
  sessionExpiresAt: string
  /** UI preference read from the `admin_nav_collapsed` cookie: sidebar shown as a rail. */
  navCollapsed: boolean
}

const getSessionInputSchema = z
  .object({
    slug: z.string().max(64).optional(),
  })
  .optional()

export const getSessionFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => getSessionInputSchema.parse(raw))
  .middleware([publicErrorMiddleware])
  .handler(async ({ data }): Promise<AdminSessionView | null> => {
    const request = getRequest()
    const requestSlug = extractRequestTenantSlug(request)
    const slug = requestSlug ?? (data?.slug ? normalizeSlug(data.slug) : null)
    if (!slug) {
      return null
    }
    if (data?.slug && requestSlug && normalizeSlug(data.slug) !== requestSlug) {
      return null
    }

    const ctx = await getAuthContext(request, slug)
    if (!ctx) {
      return null
    }

    return {
      tenantId: ctx.tenantId,
      tenantSlug: ctx.tenantSlug,
      businessType: ctx.businessType,
      appUserId: ctx.appUserId,
      email: ctx.email,
      displayName: ctx.displayName,
      locale: ctx.locale,
      preferredLocale: ctx.preferredLocale,
      roleCodes: ctx.roleCodes,
      permissions: [...ctx.permissions],
      outletIds: ctx.outletIds,
      discountLimitPct: ctx.discountLimitPct,
      sessionExpiresAt: ctx.sessionExpiresAt,
      navCollapsed: parseNavCollapsed(request.headers.get('cookie')),
    }
  })

const invalidSessionInputSchema = z.object({ slug: z.string().max(64) })

export const getInvalidSessionRefFn = createServerFn({ method: 'GET' })
  .validator((raw: unknown) => invalidSessionInputSchema.parse(raw))
  .middleware([publicErrorMiddleware])
  .handler(async ({ data }): Promise<string | null> => {
    const request = getRequest()
    return invalidSessionRef(request, extractRequestTenantSlug(request) ?? normalizeSlug(data.slug))
  })

const setLocaleInputSchema = z.object({
  locale: z.enum(['id-ID', 'en-US']),
})

export const setPreferredLocaleFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => setLocaleInputSchema.parse(raw))
  .middleware([publicErrorMiddleware, authMiddleware])
  .handler(async ({ data, context }): Promise<{ locale: Locale }> => {
    await setAppUserPreferredLocale(context.auth.tenantId, context.auth.appUserId, data.locale)
    return { locale: data.locale }
  })
