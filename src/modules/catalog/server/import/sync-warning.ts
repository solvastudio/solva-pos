import '@tanstack/react-start/server-only'
import { countActiveDevices } from '~/modules/identity/public'
import { LARGE_IMPORT_WARNING_THRESHOLD } from '../../domain/csv-columns'
import type { ImportReport } from './types'

/** Adds the large-import sync warning to a valid preview (BR-CAT-037 item 10). */
export async function withImportSyncWarning(
  tenantId: string,
  report: ImportReport,
): Promise<ImportReport> {
  if (!report.valid) return report
  const changeCount = Object.values(report.summary).reduce(
    (acc, c) => acc + c.create + c.update + (c.deactivate ?? 0),
    0,
  )
  if (changeCount <= LARGE_IMPORT_WARNING_THRESHOLD) return report
  return {
    ...report,
    syncWarning: { changeCount, activeDeviceCount: await countActiveDevices(tenantId) },
  }
}
