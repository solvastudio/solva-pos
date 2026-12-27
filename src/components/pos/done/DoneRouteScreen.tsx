import { useEffect, useState } from 'react'
import { useReturnTo } from '~/hooks/use-return-to'
import type { BootResult } from '~/pos/boot/boot'
import { observePrintJobForEntity } from '~/pos/data/print-job.repo'
import { getSaleWithDetails } from '~/pos/data/sale.repo'
import type { PrintJobRecord, SalePaymentRecord, SaleRecord } from '~/pos/db/types'
import { kickActivePrintQueue } from '~/pos/printing/runtime'
import { getSessionState } from '~/pos/session/session'
import { reprintSale } from '~/pos/usecases/print/reprint'
import { SaleDone } from './SaleDone'
import { reportLoadFailure } from '~/pos/state/load-failure'

export interface DoneRouteScreenProps {
  tenant: string
  saleId: string
  bootResult: BootResult
}

export function DoneRouteScreen({ tenant, saleId, bootResult }: DoneRouteScreenProps) {
  const returnTo = useReturnTo(tenant)
  const sessionStaff = getSessionState().staff

  const db = bootResult.kind === 'READY' ? bootResult.db : null
  const device = bootResult.kind === 'READY' ? bootResult.device : null

  const [sale, setSale] = useState<SaleRecord | null>(null)
  const [payments, setPayments] = useState<SalePaymentRecord[]>([])
  const [printJob, setPrintJob] = useState<PrintJobRecord | null>(null)

  useEffect(() => {
    if (!db || !device || !sessionStaff) return
    let cancelled = false

    void getSaleWithDetails(db, saleId)
      .then((details) => {
        if (cancelled) return
        if (details) {
          setSale(details.sale)
          setPayments(details.payments)
          setPrintJob(details.printJob)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) reportLoadFailure(err)
      })

    const sub = observePrintJobForEntity(db, saleId).subscribe({
      error: reportLoadFailure,
      next(job) {
        if (!cancelled) setPrintJob(job)
      },
    })

    return () => {
      cancelled = true
      sub.unsubscribe()
    }
  }, [db, device, saleId, sessionStaff])

  return (
      <SaleDone
        sale={sale}
        payments={payments}
        printJob={printJob}
        onReprint={
          db && sale
            ? () => {
                void reprintSale(db, sale.id).then(() => kickActivePrintQueue())
              }
            : undefined
        }
        onNewSale={() => {
          if (sale?.bill_id) {
            returnTo('/pos/tables')
          } else {
            returnTo('/pos/sell')
          }
        }}
      />
  )
}
