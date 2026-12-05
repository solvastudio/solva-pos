import '@tanstack/react-start/server-only'
import type { CatalogActor, CatalogServiceDeps } from '../auth'
import { prepareCatalogExport, streamCatalogExport } from './export-stream'
import type { CatalogExportRequest } from './types'
import { EXPORT_WRITERS } from './writers'

export type { CatalogExportFilter, CatalogExportRequest } from './types'

/**
 * Validates and prepares the export first (errors surface before streaming starts),
 * then returns the CSV chunk generator.
 */
export async function openCatalogExport(
  actor: CatalogActor,
  req: CatalogExportRequest,
  deps?: CatalogServiceDeps,
): Promise<AsyncGenerator<string>> {
  const writer = EXPORT_WRITERS[req.kind]
  const prepared = await prepareCatalogExport(actor, req, writer)
  return streamCatalogExport(actor, req, writer, prepared, deps)
}
