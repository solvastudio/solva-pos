import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { AccessDeniedView } from '~/components/layout/AccessDeniedView'
import { reportAdminAccessDeniedFn } from '~/functions/auth/access-denied.fn'
import { ADMIN_ACCESS_IDS } from '~/lib/admin-nav/access'

const forbiddenSearchSchema = z.object({
  from: z.enum(ADMIN_ACCESS_IDS).optional().catch(undefined),
})

// No guard on purpose: this is where every denied navigation lands, so guarding it would loop.
export const Route = createFileRoute('/$tenant/admin/_authed/forbidden')({
  validateSearch: (search) => forbiddenSearchSchema.parse(search),
  loaderDeps: ({ search }) => ({ from: search.from }),
  loader: async ({ deps }) => {
    try {
      return await reportAdminAccessDeniedFn({ data: { accessId: deps.from } })
    } catch {
      // The page must still render when the log call fails (for example while offline).
      return null
    }
  },
  component: ForbiddenPage,
})

function ForbiddenPage() {
  const result = Route.useLoaderData()
  return <AccessDeniedView refId={result?.ref ?? null} />
}
