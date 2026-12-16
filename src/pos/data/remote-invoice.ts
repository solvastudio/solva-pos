import {
  InvoiceLookupResponseSchema,
  type InvoiceLookupResponse,
} from '~/lib/contracts/invoice-lookup'
import { addQty, normalizeQty, parseQty } from '~/lib/kernel'
import {
  getLocalReturnedSumsBySaleLine,
  listUnsyncedCreditNoteIds,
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
 * `returned_so_far` also includes this device's returns that are not synced yet.
 */
export async function fetchRemoteInvoice(
  db: SolvaDb,
  invoiceNo: string,
  opts?: { fetch?: typeof fetch },
): Promise<RemoteInvoiceResult> {
  const cleanNo = invoiceNo.trim()
  if (!cleanNo) return { kind: 'not_found' }

  // Read before the request: a return synced mid-flight is then counted twice, never missed.
  // shortcut: an ACK lost on the way still double counts until the next sync;
  // have the lookup return credit note ids if that shows up.
  const unsynced = await listUnsyncedCreditNoteIds(db)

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
      ? { kind: 'ok', data: await addUnsyncedReturns(db, parsed.data, unsynced) }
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

async function addUnsyncedReturns(
  db: SolvaDb,
  invoice: InvoiceLookupResponse,
  unsynced: ReadonlySet<string>,
): Promise<InvoiceLookupResponse> {
  const local = await getLocalReturnedSumsBySaleLine(
    db,
    invoice.lines.map((l) => l.id),
    unsynced,
  )
  return {
    ...invoice,
    lines: invoice.lines.map((l) => {
      const extra = local.get(l.id)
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
