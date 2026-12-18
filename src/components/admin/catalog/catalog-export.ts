import { CSV_FILE_STEMS, type CsvKind } from '~/modules/catalog/shared'

export interface CatalogExportFilterParams {
  q?: string
  categoryId?: string
  type?: 'RETAIL' | 'MENU_FNB'
  sellable?: 'YES' | 'NO'
}

/** URL of the streaming catalog export route (BR-CAT-041). */
export function buildCatalogExportUrl(
  slug: string,
  kind: CsvKind,
  filter: CatalogExportFilterParams,
  template = false,
): string {
  const params = new URLSearchParams()
  params.set('kind', kind)
  if (filter.q?.trim()) params.set('q', filter.q.trim())
  if (filter.categoryId) params.set('categoryId', filter.categoryId)
  if (filter.type) params.set('type', filter.type)
  if (filter.sellable) params.set('sellable', filter.sellable)
  if (template) params.set('template', '1')
  return `/${slug}/admin/api/catalog-export?${params.toString()}`
}

/** `solva-<stem>-<slug>-<YYYYMMDD>.csv`, date in the browser's time zone (BR-CAT-041). */
export function catalogExportFileName(kind: CsvKind, slug: string, now: Date): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `solva-${CSV_FILE_STEMS[kind]}-${slug}-${y}${m}${d}.csv`
}

export type CatalogDownloadResult =
  | { ok: true }
  | { ok: false; code: string; messageKey: string | null }

/** Fetches the CSV and saves it under `fileName`; returns the API error instead of throwing. */
export async function downloadCatalogCsv(
  url: string,
  fileName: string,
): Promise<CatalogDownloadResult> {
  const res = await fetch(url, { credentials: 'same-origin' })
  if (!res.ok) {
    let code = `HTTP_${res.status}`
    let messageKey: string | null = null
    try {
      const body = (await res.json()) as { error?: { code?: string; messageKey?: string } }
      code = body.error?.code ?? code
      messageKey = body.error?.messageKey ?? null
    } catch {
      // Non-JSON error body: keep the HTTP status code.
    }
    return { ok: false, code, messageKey }
  }
  const blob = await res.blob()
  const href = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = href
  a.download = fileName
  a.click()
  URL.revokeObjectURL(href)
  return { ok: true }
}
