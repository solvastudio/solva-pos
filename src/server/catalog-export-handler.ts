import '@tanstack/react-start/server-only'
import { z } from 'zod'
import { normalizeSlug } from '~/lib/kernel'
import { openCatalogExport } from '~/modules/catalog/public'
import { CSV_FILE_STEMS, CSV_KINDS } from '~/modules/catalog/shared'
import { getAuthContext } from '~/server/auth/auth-context'
import { AppError } from '~/server/error-classify'
import { createLogger } from '~/server/log'

const log = createLogger('catalog.export')

const querySchema = z.object({
  kind: z.enum(CSV_KINDS),
  q: z.string().trim().max(100).optional(),
  categoryId: z.string().uuid().optional(),
  type: z.enum(['RETAIL', 'MENU_FNB']).optional(),
  sellable: z.enum(['YES', 'NO']).optional(),
  template: z.literal('1').optional(),
})

function jsonError(status: number, code: string, messageKey?: string): Response {
  return Response.json({ error: { code, ...(messageKey ? { messageKey } : {}) } }, { status })
}

/** `GET /<slug>/admin/api/catalog-export`: streams one catalog CSV file (BR-CAT-041). */
export async function handleCatalogExport(request: Request, rawSlug: string): Promise<Response> {
  const slug = normalizeSlug(rawSlug)
  const ctx = await getAuthContext(request, slug)
  if (!ctx) return jsonError(401, 'UNAUTHORIZED')
  if (!ctx.permissions.has('catalog.export')) return jsonError(403, 'FORBIDDEN')

  const url = new URL(request.url)
  const parsed = querySchema.safeParse(Object.fromEntries(url.searchParams))
  if (!parsed.success) return jsonError(400, 'VALIDATION_FAILED')
  const q = parsed.data

  let chunks: AsyncGenerator<string>
  try {
    chunks = await openCatalogExport(ctx, {
      kind: q.kind,
      filter: {
        search: q.q || undefined,
        categoryId: q.categoryId,
        productType: q.type,
        sellable: q.sellable,
      },
      template: q.template === '1',
    })
  } catch (err: unknown) {
    if (err instanceof AppError) {
      const status = err.code === 'FORBIDDEN' ? 403 : 400
      return jsonError(status, err.code, err.message.startsWith('admin.') ? err.message : undefined)
    }
    throw err
  }

  const iterator = chunks[Symbol.asyncIterator]()
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await iterator.next()
        if (done) controller.close()
        else controller.enqueue(encoder.encode(value))
      } catch (err: unknown) {
        log.error({ err, label: q.kind }, 'catalog export failed')
        controller.error(err)
      }
    },
    async cancel() {
      await iterator.return?.(undefined)
    },
  })

  const filename = `solva-${CSV_FILE_STEMS[q.kind]}-${slug}.csv`
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  })
}
