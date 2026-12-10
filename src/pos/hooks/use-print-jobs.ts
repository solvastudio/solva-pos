import { useEffect, useState } from 'react'
import { observeFailedPrintJobs } from '../data/print-job.repo'
import type { SolvaDb } from '../db/solva-db'
import type { PrintJobRecord } from '../db/types'

export function useFailedPrintJobs(db: SolvaDb | null): PrintJobRecord[] {
  const [jobs, setJobs] = useState<PrintJobRecord[]>([])

  useEffect(() => {
    if (!db) {
      setJobs([])
      return
    }
    const sub = observeFailedPrintJobs(db).subscribe({
      next(rows) {
        setJobs(rows)
      },
    })
    return () => sub.unsubscribe()
  }, [db])

  return jobs
}
