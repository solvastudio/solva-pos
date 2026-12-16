import {
  InvoiceLookupResponseSchema,
  type InvoiceLookupResponse,
} from '~/lib/contracts/invoice-lookup'
import { addQty, normalizeQty, parseQty } from '~/lib/kernel'
import {
  getLocalNonCashRefunds,
  getLocalReturnedSumsBySaleLine,
} from './credit-note.repo'
import type { SolvaDb } from '../db/solva-db'
import { deviceFetch } from '../sync/device-http'

export type RemoteInvoiceResult =
  | { readonly kind: 'ok'; readonly data: InvoiceLookupResponse }
  | { readonly kind: 'offline' }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'error' }

/**
 * Queries `GET /api/pos/v1/invoice?no=...` online-only (`networkMode: 'online'`),
 * never caching remote invoice responses into persistent Dexie storage.
 * `returned_so_far`, `refunded_non_cash` and `credit_note_ids` also include this device's returns the server has not received.
 */
export async function fetchRemoteInvoice(
  db: SolvaDb,
  invoiceNo: string,
  opts?: { fetch?: typeof fetch },
): Promise<RemoteInvoiceResult> {
  const cleanNo = invoiceNo.trim()
  if (!cleanNo) return { kind: 'not_found' }

  const res = await deviceFetch<unknown>(
    `/api/pos/v1/invoice?no=${encodeURIComponent(cleanNo)}`,
    {
      method: 'GET',
      db,
      fetch: opts?.fetch,
      timeoutMs: 8_000,
    },
  )

  if (res.kind === 'network' || res.kind === 'timeout') {
    return { kind: 'offline' }
  }
  if (res.kind === 'ok') {
    const parsed = InvoiceLookupResponseSchema.safeParse(res.data)
    return parsed.success
      ? { kind: 'ok', data: await addUnsyncedReturns(db, parsed.data) }
      : { kind: 'error' }
  }
  if (res.kind === 'server_error' && res.status === 404) {
    return { kind: 'not_found' }
  }
  if (res.kind === 'invalid') {
    return { kind: 'not_found' }
  }
  return { kind: 'error' }
}

export type ServerReturnCheck = 'CHECKED' | 'SKIPPED'

/**
 * Asks the server about earlier returns of an invoice stored on this device, before a return or a
 * void (BR-RTR-011). `invoice` is null when the server has nothing to add or could not be asked.
 */
export async function checkInvoiceOnServer(
  db: SolvaDb,
  invoiceNo: string,
  opts?: { fetch?: typeof fetch },
): Promise<{ check: ServerReturnCheck; invoice: InvoiceLookupResponse | null }> {
  const res = await fetchRemoteInvoice(db, invoiceNo, opts)
  if (res.kind === 'ok') return { check: 'CHECKED', invoice: res.data }
  // 404: the sale is not on the server yet, so no other register can have returned it.
  if (res.kind === 'not_found') return { check: 'CHECKED', invoice: null }
  return { check: 'SKIPPED', invoice: null }
}

async function addUnsyncedReturns(
  db: SolvaDb,
  invoice: InvoiceLookupResponse,
): Promise<InvoiceLookupResponse> {
  const known = new Set(invoice.sale.credit_note_ids ?? [])
  const lineIds = invoice.lines.map((l) => l.id)
  const [sums, refunds] = await Promise.all([
    getLocalReturnedSumsBySaleLine(db, lineIds, known),
    getLocalNonCashRefunds(db, lineIds, known),
  ])
  const byMethod = new Map(
    (invoice.sale.refunded_non_cash ?? []).map((r) => [r.method_id, r.amount]),
  )
  for (const [methodId, amount] of refunds.byMethod) {
    byMethod.set(methodId, (byMethod.get(methodId) ?? 0) + amount)
  }
  return {
    ...invoice,
    sale: {
      ...invoice.sale,
      credit_note_ids: [...known, ...refunds.creditNoteIds],
      refunded_non_cash: [...byMethod].map(([method_id, amount]) => ({ method_id, amount })),
    },
    lines: invoice.lines.map((l) => {
      const extra = sums.get(l.id)
      if (!extra) return l
      const prior = l.returned_so_far
      return {
        ...l,
        returned_so_far: {
          qty: normalizeQty(addQty(parseQty(prior.qty), parseQty(extra.qty))),
          net: prior.net + extra.net,
          sc: prior.sc + extra.sc,
          tax: prior.tax + extra.tax,
        },
      }
    }),
  }
}
