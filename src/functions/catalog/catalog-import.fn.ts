import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import {
  CSV_IMPORT_MAX_BYTES,
  CSV_KINDS,
  IMPORT_MODES,
  type CommitImportResult,
  type ImportReport,
} from '~/modules/catalog/shared'
import {
  commitAvailabilityImport,
  commitCatalogImport,
  commitPriceImport,
  commitRecipeImport,
  commitUomImport,
  getIdempotentImportResult,
  previewAvailabilityImport,
  previewCatalogImport,
  previewPriceImport,
  previewRecipeImport,
  previewUomImport,
  storeIdempotentImportResult,
  withImportSyncWarning,
} from '~/modules/catalog/public'
import type { MutationActionResult } from '~/modules/identity/shared'
import { requirePermission } from '~/server/auth/auth-middleware'
import { AppError } from '~/server/error-classify'
import { publicErrorMiddleware, runValidatedAction } from '../middleware'

const importKindSchema = z.enum(CSV_KINDS)

const previewImportInputSchema = z.object({
  kind: importKindSchema,
  csvText: z
    .string()
    .refine((val) => Buffer.byteLength(val, 'utf8') <= CSV_IMPORT_MAX_BYTES, {
      message: 'CSV file size exceeds 10 MB limit',
    }),
  fileName: z.string().trim().min(1).max(160),
  mode: z.enum(IMPORT_MODES).optional(),
  generateBarcodes: z.boolean().optional(),
})

const commitImportInputSchema = z.object({
  kind: importKindSchema,
  token: z.string().trim().min(1).max(128),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
})

export const previewImportFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => previewImportInputSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('catalog.manage')])
  .handler(async ({ data, context }): Promise<MutationActionResult<ImportReport>> => {
    return runValidatedAction(async () => {
      let report: ImportReport
      switch (data.kind) {
        case 'catalog':
          if (!data.mode) throw new AppError('VALIDATION_FAILED', 'Import mode is required')
          report = await previewCatalogImport(context.auth, data.csvText, data.fileName, data.mode, undefined, {
            generateBarcodes: data.generateBarcodes,
          })
          break
        case 'uom':
          if (!data.mode) throw new AppError('VALIDATION_FAILED', 'Import mode is required')
          report = await previewUomImport(context.auth, data.csvText, data.fileName, data.mode, undefined, {
            generateBarcodes: data.generateBarcodes,
          })
          break
        case 'recipe':
          if (!data.mode) throw new AppError('VALIDATION_FAILED', 'Import mode is required')
          report = await previewRecipeImport(context.auth, data.csvText, data.fileName, data.mode)
          break
        case 'price':
          report = await previewPriceImport(context.auth, data.csvText, data.fileName)
          break
        case 'availability':
          report = await previewAvailabilityImport(context.auth, data.csvText, data.fileName)
          break
      }
      return withImportSyncWarning(context.auth.tenantId, report)
    })
  })

export const commitImportFn = createServerFn({ method: 'POST' })
  .validator((raw: unknown) => commitImportInputSchema.parse(raw))
  .middleware([publicErrorMiddleware, requirePermission('catalog.manage')])
  .handler(async ({ data, context }): Promise<MutationActionResult<CommitImportResult>> => {
    return runValidatedAction(async () => {
      if (data.idempotencyKey) {
        const cached = getIdempotentImportResult({
          idempotencyKey: data.idempotencyKey,
          tenantId: context.auth.tenantId,
          userId: context.auth.appUserId,
          kind: data.kind,
        })
        if (cached) {
          return cached
        }
      }

      let res: CommitImportResult
      switch (data.kind) {
        case 'catalog':
          res = await commitCatalogImport(context.auth, data.token)
          break
        case 'uom':
          res = await commitUomImport(context.auth, data.token)
          break
        case 'recipe':
          res = await commitRecipeImport(context.auth, data.token)
          break
        case 'price':
          res = await commitPriceImport(context.auth, data.token)
          break
        case 'availability':
          res = await commitAvailabilityImport(context.auth, data.token)
          break
      }

      if (data.idempotencyKey) {
        storeIdempotentImportResult({
          idempotencyKey: data.idempotencyKey,
          tenantId: context.auth.tenantId,
          userId: context.auth.appUserId,
          kind: data.kind,
          result: res,
        })
      }
      return res
    })
  })
