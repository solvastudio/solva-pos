import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { loadProductTypesBySku } from '~/pos/data/catalog.repo'
import { getLocalNonCashRefunds, getLocalReturnedSumsBySaleLine } from '~/pos/data/credit-note.repo'
import {
  checkInvoiceOnServer,
  fetchRemoteInvoice,
  type ServerReturnCheck,
} from '~/pos/data/remote-invoice'
import { findLocalSaleByInvoiceNo, getSaleWithDetails } from '~/pos/data/sale.repo'
import type { SolvaDb } from '~/pos/db/solva-db'
import {
  normalizeLocalSale,
  normalizeRemoteInvoice,
  type NormalizedSource,
} from '~/pos/domain/return-source'

interface LoadedSource {
  source: NormalizedSource
  check: ServerReturnCheck
}

async function readLocalSaleSource(db: SolvaDb, id: string): Promise<LoadedSource | null> {
  const details = await getSaleWithDetails(db, id)
  if (!details) return null
  // A voided invoice cannot be returned, so there is nothing to ask the server.
  let check: ServerReturnCheck = 'CHECKED'
  if (details.sale.status !== 'VOID') {
    const server = await checkInvoiceOnServer(db, details.sale.invoice_no)
    if (server.invoice) {
      return { source: normalizeRemoteInvoice(server.invoice), check: server.check }
    }
    check = server.check
  }
  const lineIds = details.lines.map((l) => l.id)
  const priorMap = await getLocalReturnedSumsBySaleLine(db, lineIds)
  const missingSkuIds = details.lines
    .filter((l) => !l.product_type && l.sku_id)
    .map((l) => l.sku_id!)
  const fallbackTypeBySku = await loadProductTypesBySku(db, missingSkuIds)
  const refunds = await getLocalNonCashRefunds(db, lineIds)
  return {
    source: normalizeLocalSale(details, priorMap, fallbackTypeBySku, refunds.byMethod),
    check,
  }
}

/** Finds the invoice to return, asking the server first when it can (BR-RTR-011). */
export function useReturnSource({
  db,
  saleId,
  initialInvoiceNo,
  onLoaded,
  onLookupStart,
}: {
  db: SolvaDb | null | undefined
  saleId: string
  initialInvoiceNo?: string
  /** A fresh invoice is on screen: drop whatever was typed for the previous one. */
  onLoaded: () => void
  onLookupStart: () => void
}) {
  const [lookupStatus, setLookupStatus] = useState<
    'idle' | 'loading' | 'offline' | 'not_found' | 'error'
  >('idle')
  const [source, setSource] = useState<NormalizedSource | null>(null)
  const [serverCheck, setServerCheck] = useState<ServerReturnCheck>('CHECKED')
  const lookupSeqRef = useRef(0)

  function apply(next: NormalizedSource, check: ServerReturnCheck) {
    setSource(next)
    setServerCheck(check)
    onLoaded()
  }

  async function loadSale(database: SolvaDb, id: string) {
    setLookupStatus('loading')
    const next = await readLocalSaleSource(database, id)
    setLookupStatus(next ? 'idle' : 'not_found')
    if (next) apply(next.source, next.check)
  }

  async function runInvoiceLookup(invoiceNoRaw: string) {
    if (!db) return
    const invoiceNo = invoiceNoRaw.trim()
    if (!invoiceNo) return
    lookupSeqRef.current += 1
    const seq = lookupSeqRef.current
    setLookupStatus('loading')
    onLookupStart()

    try {
      const local = await findLocalSaleByInvoiceNo(db, invoiceNo)
      if (local) {
        const next = await readLocalSaleSource(db, local.id)
        if (seq !== lookupSeqRef.current) return
        if (next) {
          apply(next.source, next.check)
          setLookupStatus('idle')
        } else {
          setLookupStatus('not_found')
        }
        return
      }

      const remote = await fetchRemoteInvoice(db, invoiceNo)
      if (seq !== lookupSeqRef.current) return
      if (remote.kind === 'ok') {
        apply(normalizeRemoteInvoice(remote.data), 'CHECKED')
        setLookupStatus('idle')
        return
      }

      setSource(null)
      if (remote.kind === 'offline') setLookupStatus('offline')
      else if (remote.kind === 'not_found') setLookupStatus('not_found')
      else setLookupStatus('error')
    } catch {
      if (seq === lookupSeqRef.current) setLookupStatus('error')
    }
  }

  const loadInitialSource = useEffectEvent((openDb: NonNullable<typeof db>) => {
    if (saleId && saleId !== 'lookup') {
      void loadSale(openDb, saleId).catch(() => setLookupStatus('error'))
    } else if (initialInvoiceNo) {
      void runInvoiceLookup(initialInvoiceNo)
    }
  })
  useEffect(() => {
    if (db) loadInitialSource(db)
  }, [db, saleId, initialInvoiceNo])

  return {
    source,
    serverCheck,
    lookupStatus,
    runInvoiceLookup,
    clearSource: () => setSource(null),
  }
}
