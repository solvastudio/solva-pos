import { describe, expect, it, vi } from 'vitest'
import { publicErrorMiddleware, runValidatedAction } from './middleware'

const { warn } = vi.hoisted(() => ({ warn: vi.fn() }))
vi.mock('~/server/log', () => ({ createLogger: () => ({ warn, error: vi.fn(), info: vi.fn() }) }))

describe('runValidatedAction', () => {
  it('forwards string errorParams from AppError.meta.params on VALIDATION_FAILED', async () => {
    const err = Object.assign(new Error('admin.catalog.barcodeTakenBy'), {
      code: 'VALIDATION_FAILED',
      meta: { params: { product: 'Susu', ignored: 123 } },
    })
    const res = await runValidatedAction(async () => {
      throw err
    })
    expect(res).toEqual({
      ok: false,
      errorKey: 'admin.catalog.barcodeTakenBy',
      errorParams: { product: 'Susu' },
    })
  })

  it('replaces an internal sentence with a translatable key and logs the real one', async () => {
    await publicErrorMiddleware.options.server!({ next: async () => ({}) } as never)
    const err = Object.assign(new Error('Table not found'), { code: 'VALIDATION_FAILED' })
    const res = await runValidatedAction(async () => {
      throw err
    })
    expect(res).toEqual({ ok: false, errorKey: 'admin.settings.actionRejected' })
    expect(warn).toHaveBeenCalledWith({ reason: 'Table not found' }, 'validation rejected without an i18n key')
  })

  it('omits errorParams when VALIDATION_FAILED has no meta params', async () => {
    const err = Object.assign(new Error('admin.catalog.barcodeNotFound'), {
      code: 'VALIDATION_FAILED',
    })
    const res = await runValidatedAction(async () => {
      throw err
    })
    expect(res).toEqual({
      ok: false,
      errorKey: 'admin.catalog.barcodeNotFound',
    })
    expect('errorParams' in res).toBe(false)
  })
})
