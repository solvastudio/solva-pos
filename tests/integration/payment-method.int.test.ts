import { webcrypto } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createIdGenerator } from '~/lib/kernel'
import {
  __clearDeviceAuthCacheForTests,
  __clearTenantCacheForTests,
  createTenant,
  listPaymentMethods,
  savePaymentMethod,
  type IdentityAuthActor,
} from '~/modules/identity/public'
import { PERMISSION_CODES } from '~/modules/identity/shared'
import { resetLimitersForTests } from '~/server/auth/rate-limit/limiters'
import { __resetPushLimitsForTests } from '~/server/auth/rate-limit/push-limits'
import { composeServer, resetCompositionForTests } from '~/server/composition'
import { closePools } from '~/server/db'
import { resetEnvForTests } from '~/server/env'
import { uniqueSlug } from './helpers/tenants'

const idGen = createIdGenerator({
  nowMs: () => Date.now(),
  nextUint32: () => {
    const buf = new Uint32Array(1)
    webcrypto.getRandomValues(buf)
    return buf[0]!
  },
})

const testOp = { platformUserId: idGen.newId(), email: 'op-payment-method@example.test' }

beforeEach(() => {
  resetEnvForTests()
  __clearTenantCacheForTests()
  __clearDeviceAuthCacheForTests()
  resetLimitersForTests()
  __resetPushLimitsForTests()
  resetCompositionForTests()
  composeServer()
})

afterAll(async () => {
  await closePools()
})

async function setup(): Promise<IdentityAuthActor> {
  const slug = uniqueSlug('pm')
  const created = await createTenant(testOp, {
    name: `Pm ${slug}`,
    slug,
    ownerEmail: `owner-${slug}@example.test`,
    ownerDisplayName: 'Owner Pm',
  })
  return {
    tenantId: created.tenantId,
    tenantSlug: slug,
    authOrgId: 'org-pm',
    appUserId: created.ownerInvite.appUserId,
    outletIds: null,
    permissions: new Set(PERMISSION_CODES),
  }
}

describe('savePaymentMethod: stale edits, locked code, and i18n error keys', () => {
  it('rejects an edit made from a stale version and keeps the newer data', async () => {
    const actor = await setup()
    const created = await savePaymentMethod(actor, {
      code: 'QRIS',
      name: 'QRIS',
      kind: 'NON_CASH',
      requiresReference: false,
      sortOrder: 1,
      isActive: true,
    })

    const edited = await savePaymentMethod(actor, {
      id: created.id,
      expectedVersion: created.version,
      code: 'QRIS',
      name: 'QRIS Dinamis',
      kind: 'NON_CASH',
      requiresReference: true,
      sortOrder: 1,
      isActive: true,
    })
    expect(edited.version).toBeGreaterThan(created.version)

    // A second editor still holds the old version.
    await expect(
      savePaymentMethod(actor, {
        id: created.id,
        expectedVersion: created.version,
        code: 'QRIS',
        name: 'QRIS Lama',
        kind: 'NON_CASH',
        requiresReference: false,
        sortOrder: 1,
        isActive: true,
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.settings.paymentMethods.errVersionConflict',
    })

    const stored = (await listPaymentMethods(actor)).find((m) => m.id === created.id)
    expect(stored?.name).toBe('QRIS Dinamis')
    expect(stored?.version).toBe(edited.version)
  })

  it('treats an edit without expectedVersion as stale', async () => {
    const actor = await setup()
    const created = await savePaymentMethod(actor, {
      code: 'QRIS',
      name: 'QRIS',
      kind: 'NON_CASH',
      requiresReference: false,
      sortOrder: 1,
      isActive: true,
    })

    await expect(
      savePaymentMethod(actor, {
        id: created.id,
        code: 'QRIS',
        name: 'Tanpa versi',
        kind: 'NON_CASH',
        requiresReference: false,
        sortOrder: 1,
        isActive: true,
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.settings.paymentMethods.errVersionConflict',
    })
  })

  it('does not allow the code of an existing method to change', async () => {
    const actor = await setup()
    const created = await savePaymentMethod(actor, {
      code: 'QRIS',
      name: 'QRIS',
      kind: 'NON_CASH',
      requiresReference: false,
      sortOrder: 1,
      isActive: true,
    })

    await expect(
      savePaymentMethod(actor, {
        id: created.id,
        expectedVersion: created.version,
        code: 'QRIS2',
        name: 'QRIS',
        kind: 'NON_CASH',
        requiresReference: false,
        sortOrder: 1,
        isActive: true,
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.settings.paymentMethods.errCodeLocked',
    })

    const stored = (await listPaymentMethods(actor)).find((m) => m.id === created.id)
    expect(stored?.code).toBe('QRIS')
  })

  it('returns i18n keys for duplicate code, unknown id, and a CASH type change', async () => {
    const actor = await setup()
    await savePaymentMethod(actor, {
      code: 'QRIS',
      name: 'QRIS',
      kind: 'NON_CASH',
      requiresReference: false,
      sortOrder: 1,
      isActive: true,
    })

    await expect(
      savePaymentMethod(actor, {
        code: 'QRIS',
        name: 'QRIS lagi',
        kind: 'NON_CASH',
        requiresReference: false,
        sortOrder: 2,
        isActive: true,
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.settings.paymentMethods.errCodeDuplicate',
    })

    await expect(
      savePaymentMethod(actor, {
        id: idGen.newId(),
        expectedVersion: 1,
        code: 'GHOST',
        name: 'Ghost',
        kind: 'NON_CASH',
        requiresReference: false,
        sortOrder: 3,
        isActive: true,
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.settings.paymentMethods.errNotFound',
    })

    const cash = (await listPaymentMethods(actor)).find((m) => m.kind === 'CASH')!
    await expect(
      savePaymentMethod(actor, {
        id: cash.id,
        expectedVersion: cash.version,
        code: cash.code,
        name: cash.name,
        kind: 'NON_CASH',
        requiresReference: false,
        sortOrder: cash.sortOrder,
        isActive: true,
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.settings.paymentMethods.errCashKindLocked',
    })
  })
})

describe('savePaymentMethod: concurrent writers', () => {
  it('lets only one of two simultaneous edits from the same version win', async () => {
    const actor = await setup()
    const created = await savePaymentMethod(actor, {
      code: 'QRIS',
      name: 'QRIS',
      kind: 'NON_CASH',
      requiresReference: false,
      sortOrder: 1,
      isActive: true,
    })
    const edit = (name: string) =>
      savePaymentMethod(actor, {
        id: created.id,
        expectedVersion: created.version,
        code: 'QRIS',
        name,
        kind: 'NON_CASH',
        requiresReference: false,
        sortOrder: 1,
        isActive: true,
      })

    const results = await Promise.allSettled([edit('A'), edit('B')])
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected')

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    expect(rejected[0]!.reason).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.settings.paymentMethods.errVersionConflict',
    })
  })

  it('reports a duplicate code as a validation error when two creates race', async () => {
    const actor = await setup()
    const create = () =>
      savePaymentMethod(actor, {
        code: 'DANA',
        name: 'DANA',
        kind: 'NON_CASH',
        requiresReference: false,
        sortOrder: 2,
        isActive: true,
      })

    const results = await Promise.allSettled([create(), create()])
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected')

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(rejected[0]!.reason).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'admin.settings.paymentMethods.errCodeDuplicate',
    })
  })
})
