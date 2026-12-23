import { useTranslation } from 'react-i18next'
import { Button } from '~/components/ui/Button'
import { useToast } from '~/components/ui/Toast'
import { dismissPrintJob } from '~/pos/data/print-job.repo'
import type { SolvaDb } from '~/pos/db/solva-db'
import { useFailedPrintJobs } from '~/pos/hooks/use-print-jobs'
import { kickActivePrintQueue } from '~/pos/printing/runtime'
import { retryFailedPrintJob } from '~/pos/usecases/print/reprint'

export function FailedPrintJobs({ db }: { db: SolvaDb | null }) {
  const { t } = useTranslation()
  const { show: showToast } = useToast()
  const failedJobs = useFailedPrintJobs(db)

  async function handleRetryFailedJob(job: Parameters<typeof retryFailedPrintJob>[1]) {
    if (!db) return
    try {
      await retryFailedPrintJob(db, job)
    } catch {
      showToast({ tone: 'danger', message: t('pos.print.retryJobFailed') })
      return
    }
    void kickActivePrintQueue()
  }

  return (
    <div className="mt-2 border-t border-line pt-3">
      <h3 className="text-label font-semibold text-ink">{t('pos.settings.failedJobsHeading')}</h3>
      {failedJobs.length === 0 ? (
        <p className="mt-1 text-caption text-ink-soft">{t('pos.print.noFailedJobs')}</p>
      ) : (
        <div className="mt-2 flex flex-col gap-2">
          {failedJobs.map((job) => (
            <div
              key={job.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line p-2 text-body"
            >
              <div>
                <span className="font-medium text-ink">
                  {t(`pos.print.jobKind${job.kind}`, { defaultValue: job.kind })}
                </span>
                {job.last_error ? (
                  <p className="text-caption text-danger-ink">{job.last_error}</p>
                ) : null}
              </div>
              <div className="flex gap-2">
                {job.kind !== 'CASH_DRAWER' ? (
                  <Button
                    type="button"
                    variant="tonal"
                    size="sm"
                    onClick={() => void handleRetryFailedJob(job)}
                  >
                    {t('pos.print.retryJob')}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => db && void dismissPrintJob(db, job.id)}
                >
                  {t('pos.print.dismissJob')}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
