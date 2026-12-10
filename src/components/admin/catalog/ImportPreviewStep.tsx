import { useTranslation } from 'react-i18next'
import { Button, Card, Check, Chip, Dialog, Download } from '~/components/ui'
import type { ImportReport } from '~/modules/catalog/shared'
import { buildErrorFileCsv } from './import-error-file'
import { triggerDownload } from './trigger-download'

export interface ImportPreviewStepProps {
  report: ImportReport
  fileName: string
  setReport: (report: null) => void
  setErrorMsg: (message: string | null) => void
  confirmOpen: boolean
  setConfirmOpen: (open: boolean) => void
  commitMut: { isPending: boolean; mutate: () => void }
}

/** Step 2 of the import wizard: what the file would change, and the confirmation. */
export function ImportPreviewStep({
  report,
  fileName,
  setReport,
  setErrorMsg,
  confirmOpen,
  setConfirmOpen,
  commitMut,
}: ImportPreviewStepProps) {
  const { t } = useTranslation()
  const totalAffected = report
    ? Object.values(report.summary).reduce(
        (acc, c) => acc + c.create + c.update + (c.deactivate ?? 0),
        0,
      )
    : 0

  return (
    <Card padding="admin" className="flex flex-col gap-5">
      {report.valid ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-control border border-success-line bg-success-soft px-3 py-2.5 text-body font-medium text-success-ink"
        >
          <Check className="size-4 shrink-0" aria-hidden="true" />
          <span>{t('admin.import.validReadyBanner')}</span>
        </div>
      ) : null}
      {report.valid && report.autoCodeCount ? (
        <p role="status" className="text-body text-ink">
          {t('admin.import.autoCodeCount', { count: report.autoCodeCount })}
        </p>
      ) : null}
      {report.warnings.length > 0 ? (
        <div className="rounded-sm border border-warning-line bg-warning-soft p-3">
          <p className="text-caption font-semibold text-ink">
            {t('admin.import.warningsTitle')}
          </p>
          <ul className="mt-1 list-disc pl-5 text-caption text-ink-soft">
            {report.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {report.syncWarning ? (
        <div
          role="status"
          className="rounded-sm border border-warning-line bg-warning-soft p-3 text-body text-ink"
        >
          {t('admin.import.syncWarning', {
            changes: report.syncWarning.changeCount,
            devices: report.syncWarning.activeDeviceCount,
          })}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {Object.entries(report.summary).map(([entity, counts]) => (
          <div key={entity} className="rounded-sm border border-line bg-surface-sunken p-3">
            <p className="text-caption font-semibold text-ink">
              {t(`admin.import.entity.${entity}`, { defaultValue: entity })}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Chip status="synced" label={t('admin.import.summaryCreate', { count: counts.create })} />
              <Chip
                status="open_price"
                label={t('admin.import.summaryUpdate', { count: counts.update })}
              />
              <Chip
                status="inactive"
                label={t('admin.import.summaryUnchanged', { count: counts.unchanged })}
              />
              {counts.deactivate ? (
                <Chip
                  status="needs_attention"
                  label={t('admin.import.summaryRemove', { count: counts.deactivate })}
                />
              ) : null}
            </div>
          </div>
        ))}
      </div>

      {report.barcodeRemovals && report.barcodeRemovals.length > 0 ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-body font-semibold text-warning-ink">
            {t('admin.import.barcodeRemovalsTitle', { count: report.barcodeRemovals.length })}
          </h3>
          <ul className="max-h-64 divide-y divide-line overflow-y-auto rounded-sm border border-line">
            {report.barcodeRemovals.map((r) => (
              <li
                key={`${r.row}-${r.barcode}`}
                className="px-3 py-2 font-mono text-caption text-ink"
              >
                {t('admin.import.barcodeRemovalItem', {
                  row: r.row,
                  sku: r.skuCode,
                  barcode: r.barcode,
                })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {!report.valid ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-h3 font-semibold text-danger-ink">
              {t('admin.import.errorsTitle', { count: report.totalErrors })}
            </h3>
            {report.errorFile && report.errorFile.rows.length > 0 ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  if (!report.errorFile) return
                  const csv = buildErrorFileCsv(report.errorFile, (key) =>
                    t(`admin.${key}`, { defaultValue: key }),
                  )
                  triggerDownload(`errors-${fileName}`, csv)
                }}
              >
                <Download className="size-4" />
                {t('admin.import.downloadErrorsCsv')}
              </Button>
            ) : null}
          </div>
          {report.modeMismatch ? (
            <div
              role="status"
              className="rounded-sm border border-warning-line bg-warning-soft p-3 text-body text-ink"
            >
              {t(
                report.modeMismatch.mode === 'add'
                  ? 'admin.import.modeHintAdd'
                  : 'admin.import.modeHintUpdate',
                { count: report.modeMismatch.rowCount },
              )}
            </div>
          ) : null}
          <div className="overflow-x-auto rounded-sm border border-line">
            <table className="w-full text-left text-body">
              <thead className="border-b border-line bg-surface-sunken text-caption font-semibold text-ink-soft">
                <tr>
                  <th className="px-3 py-2">{t('admin.import.errorColRow')}</th>
                  <th className="px-3 py-2">{t('admin.import.errorColField')}</th>
                  <th className="px-3 py-2">{t('admin.import.errorColMessage')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {report.errors.map((err, i) => (
                  <tr key={`${err.row}-${err.column}-${i}`}>
                    <td className="px-3 py-2 font-mono">{err.row}</td>
                    <td className="px-3 py-2 font-mono">{err.column}</td>
                    <td className="px-3 py-2 text-danger-ink">
                      <div>{t(`admin.${err.messageKey}`, { defaultValue: err.code })}</div>
                      <span className="font-mono text-caption text-ink-soft">{err.code}</span>
                      {err.code === 'VARIANT_MODE_LOCKED' ? (
                        <p className="text-caption text-ink-soft">
                          {t('admin.import.variantModeLockedHint')}
                        </p>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {report.totalErrors > report.errors.length ? (
            <p className="text-caption text-ink-soft">
              {t('admin.import.errorsTruncated', {
                shown: report.errors.length,
                total: report.totalErrors,
              })}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setReport(null)
            setErrorMsg(null)
          }}
        >
          {t('common.back')}
        </Button>
        {report.valid && report.token ? (
          <Button
            type="button"
            loading={commitMut.isPending}
            onClick={() => setConfirmOpen(true)}
          >
            {t('admin.import.confirmApply')}
          </Button>
        ) : null}
      </div>

      <Dialog
        open={confirmOpen}
        dismissible={!commitMut.isPending}
        onOpenChange={(next) => {
          if (!commitMut.isPending) setConfirmOpen(next)
        }}
        title={t('admin.import.confirmTitle')}
      >
        <p className="text-body text-ink-soft">
          {t('admin.import.confirmDesc', { count: totalAffected })}
        </p>
        {commitMut.isPending ? (
          <p className="mt-2 text-caption text-ink-soft">
            {t('admin.import.committingHint')}
          </p>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={commitMut.isPending}
            onClick={() => setConfirmOpen(false)}
          >
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            loading={commitMut.isPending}
            onClick={() => commitMut.mutate()}
          >
            {t('admin.import.confirmApply')}
          </Button>
        </div>
      </Dialog>
    </Card>
  )
}
