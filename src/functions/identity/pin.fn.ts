import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { deletePin, getOwnPinStatus, setOwnPin } from '~/modules/identity/public'
import type { MutationActionResult } from '~/modules/identity/shared'
import { authMiddleware, requirePermission } from '~/server/auth/auth-middleware'
import { publicErrorMiddleware, runValidatedAction } from '../middleware'

export const getOwnPinStatusFn = createServerFn({ method: 'GET' })
  .middleware([publicErrorMiddleware, authMiddleware])
  .handler(async ({ context }) => getOwnPinStatus(context.auth))

export const setOwnPinFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) =>
    z.object({ password: z.string().min(1).max(128), pin: z.string().min(1).max(12) }).parse(raw),
  )
  .middleware([publicErrorMiddleware, authMiddleware])
  .handler(async ({ data, context }): Promise<MutationActionResult<{ pinEpoch: number }>> =>
    runValidatedAction(() => setOwnPin(context.auth, data)),
  )

export const deletePinFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => z.object({ userId: z.string().uuid() }).parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('user.manage')])
  .handler(async ({ data, context }): Promise<MutationActionResult<{ userId: string }>> =>
    runValidatedAction(() => deletePin(context.auth, data)),
  )
