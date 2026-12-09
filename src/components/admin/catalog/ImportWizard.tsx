import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Button,
  Card,
  Check,
  Chip,
  Dialog,
  Download,
  Field,
  FieldError,
  Info,
  Radio,
  Select,
  Stepper,
  Upload,
  X,
  useToast,
} from '~/components/ui'
import { cn } from '~/lib/cn'
import { commitImportFn, previewImportFn } from '~/functions/catalog/catalog-import.fn'
import {
  CATALOG_CSV_COLUMNS,
  CSV_IMPORT_MAX_BYTES,
  KINDS_WITH_IMPORT_MODE,
  type CommitImportResult,
  type ImportKind,
  type ImportMode,
  type ImportReport,
} from '~/modules/catalog/shared'
import { qk } from '~/queries/keys'
import {
  buildCatalogExportUrl,
  catalogExportFileName,
  downloadCatalogCsv,
} from './catalog-export'
import { buildErrorFileCsv } from './import-error-file'

const LARGE_TEXTAREA_BYTES = 500 * 1024

const CATALOG_TEMPLATE = [
  CATALOG_CSV_COLUMNS.join(','),
  'Minuman,KP-100,Kopi Aren,MENU_FNB,pcs,KP-100,,8991001000002|8991001000026,18000,Y,Y,N,Y',
  'Pakaian,KA-200,Kaos Polos,RETAIL,pcs,KA-200-S,Ukuran S,8991001000019,75000,Y,Y,N,Y',
].join('\n')

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function triggerDownload(fileName: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.click()
  URL.revokeObjectURL(url)
}

export interface ImportWizardProps {
  tenantSlug: string
  /** Holds `catalog.import`: the "catalog" and "uom" CSV kinds are offered. */
  canImportCatalog: boolean
  /** Holds `catalog.export`: enables dynamic templates for UOM, price, and availability. */
  canExport?: boolean
}

export function ImportWizard({
  tenantSlug,
  canImportCatalog,
  canExport = true,
}: ImportWizardProps) {
  const { t } = useTranslation()
  const idPrefix = useId()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const toast = useToast()
  const queryClient = useQueryClient()

  const [kind, setKind] = useState<ImportKind>(canImportCatalog ? 'catalog' : 'price')
  // No default mode: the user must choose one before the preview (BR-CAT-037 item 2).
  const [mode, setMode] = useState<ImportMode | null>(null)
  const [modeError, setModeError] = useState<string | null>(null)
  const modeGroupRef = useRef<HTMLDivElement | null>(null)
  const [fileName, setFileName] = useState('import.csv')
  const [selectedFile, setSelectedFile] = useState<{ name: string; size: number } | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [csvText, setCsvText] = useState('')
  const [largeFileName, setLargeFileName] = useState<string | null>(null)
  const [templateBusy, setTemplateBusy] = useState(false)
  const [report, setReport] = useState<ImportReport | null>(null)
  const [commitResult, setCommitResult] = useState<CommitImportResult | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const stepIndex = commitResult ? 2 : report ? 1 : 0
  const supportsMode = KINDS_WITH_IMPORT_MODE.includes(kind)
  const hasCsvInput = csvText.trim().length > 0
  const dataRowCount = hasCsvInput ? Math.max(0, csvText.trim().split(/\r?\n/).length - 1) : 0

  const previewMut = useMutation({
    retry: 0,
    mutationFn: () =>
      previewImportFn({
        data: { kind, csvText, fileName, ...(supportsMode && mode ? { mode } : {}) },
      }),
    onSuccess: (res) => {
      if (!res.ok) {
        setErrorMsg(t(res.errorKey as never))
        return
      }
      setErrorMsg(null)
      setReport(res.data)
    },
    onError: (err) => setErrorMsg(err.message),
  })

  const commitMut = useMutation({
    retry: 0,
    mutationFn: () =>
      commitImportFn({
        data: {
          kind,
          token: report?.token ?? '',
          idempotencyKey: report?.token,
        },
      }),
    onSuccess: (res) => {
      setConfirmOpen(false)
      if (!res.ok) {
        setErrorMsg(t(res.errorKey as never))
        return
      }
      setErrorMsg(null)
      setCommitResult(res.data)
      queryClient.invalidateQueries({ queryKey: qk.products(tenantSlug) })
      queryClient.invalidateQueries({ queryKey: ['catalog', tenantSlug, 'product'] })
      queryClient.invalidateQueries({ queryKey: qk.categories(tenantSlug) })
      queryClient.invalidateQueries({ queryKey: qk.uoms(tenantSlug) })
      queryClient.invalidateQueries({ queryKey: qk.priceMatrix(tenantSlug) })
      queryClient.invalidateQueries({ queryKey: qk.availabilityMatrix(tenantSlug) })
      toast.show({ tone: 'success', message: t('admin.import.doneTitle') })
    },
    onError: (err) => {
      setConfirmOpen(false)
      setErrorMsg(err.message)
    },
  })

  const totalAffected = report
    ? Object.values(report.summary).reduce(
        (acc, c) => acc + c.create + c.update + (c.deactivate ?? 0),
        0,
      )
    : 0

  function clearSelectedFile() {
    setSelectedFile(null)
    setLargeFileName(null)
    setCsvText('')
    setFileName('import.csv')
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  function handleFileChange(file: File | null) {
    if (!file) return
    if (file.size > CSV_IMPORT_MAX_BYTES) {
      setErrorMsg(t('admin.import.tooLargeError'))
      return
    }
    setFileName(file.name)
    setSelectedFile({ name: file.name, size: file.size })
    file.text().then((txt) => {
      setCsvText(txt)
      setLargeFileName(file.size > LARGE_TEXTAREA_BYTES ? file.name : null)
      setErrorMsg(null)
    })
  }

  async function handleDownloadTemplate() {
    const outName = catalogExportFileName(kind, tenantSlug, new Date())
    if (kind === 'catalog') {
      triggerDownload(outName, CATALOG_TEMPLATE)
      return
    }
    setTemplateBusy(true)
    try {
      const result = await downloadCatalogCsv(
        buildCatalogExportUrl(tenantSlug, kind, {}, true),
        outName,
      )
      if (!result.ok) {
        const fallback = t('admin.catalog.export.failed', { code: result.code })
        toast.show({
          tone: 'danger',
          message: result.messageKey ? t(result.messageKey, { defaultValue: fallback }) : fallback,
        })
      }
    } finally {
      setTemplateBusy(false)
    }
  }

  function handlePreview() {
    if (supportsMode && mode === null) {
      setModeError(t('admin.import.modeRequired'))
      modeGroupRef.current?.querySelector<HTMLElement>('[role="radio"]')?.focus()
      return
    }
    setModeError(null)
    previewMut.mutate()
  }

  return (
    <div className="flex flex-col gap-6">
      <Stepper
        ariaLabel={t('admin.import.stepsLabel')}
        activeIndex={stepIndex}
        steps={[
          { id: 'select', label: t('admin.import.stepSelect') },
          { id: 'preview', label: t('admin.import.stepPreview') },
          { id: 'done', label: t('admin.import.stepDone') },
        ]}
      />

      {errorMsg ? (
        <p role="alert" className="text-body text-danger-ink">
          {errorMsg}
        </p>
      ) : null}

      {stepIndex === 0 ? (
        <Card padding="admin" className="flex flex-col gap-5">
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="min-w-56 flex-1">
                <Field label={t('admin.import.kindLabel')} htmlFor={`${idPrefix}-kind`}>
                  <Select
                    id={`${idPrefix}-kind`}
                    value={kind}
                    onValueChange={(v) => {
                      setKind(v as ImportKind)
                      setErrorMsg(null)
                      setModeError(null)
                    }}
                    options={[
                      ...(canImportCatalog
                        ? [
                            { value: 'catalog', label: t('admin.import.kindCatalog') },
                            { value: 'uom', label: t('admin.import.kindUom') },
                          ]
                        : []),
                      { value: 'price', label: t('admin.import.kindPrice') },
                      { value: 'availability', label: t('admin.import.kindAvailability') },
                    ]}
                  />
                </Field>
              </div>
              {kind === 'catalog' || canExport ? (
                <Button
                  type="button"
                  variant="secondary"
                  loading={templateBusy}
                  leadingIcon={<Download className="size-4" />}
                  onClick={handleDownloadTemplate}
                >
                  {t('admin.import.downloadTemplate')}
                </Button>
              ) : (
                <p className="text-caption text-ink-soft">
                  {t('admin.import.templateNeedsExport')}
                </p>
              )}
            </div>

            <div className="flex items-start gap-2 rounded-control border border-line bg-surface-sunken px-3 py-2 text-caption text-ink-soft">
              <Info className="mt-0.5 size-4 shrink-0 text-ink-soft" aria-hidden="true" />
              <span>{t('admin.import.spreadsheetGuide')}</span>
            </div>
          </div>

          <div className="border-t border-line pt-5">
            {supportsMode ? (
              <div ref={modeGroupRef} className="flex flex-col gap-2">
                <p className="text-label font-medium text-ink">{t('admin.import.modeLabel')}</p>
                <Radio
                  ariaLabel={t('admin.import.modeLabel')}
                  value={mode ?? ''}
                  onValueChange={(v) => {
                    setMode(v as ImportMode)
                    setModeError(null)
                  }}
                  className="grid grid-cols-1 gap-2 sm:grid-cols-2"
                  options={[
                    { value: 'add', label: t('admin.import.modeAdd') },
                    { value: 'update', label: t('admin.import.modeUpdate') },
                  ]}
                />
                {modeError ? <FieldError>{modeError}</FieldError> : null}
                {kind === 'catalog' && mode === 'add' ? (
                  <p className="text-caption text-ink-soft">{t('admin.import.autoCodeGuide')}</p>
                ) : null}
              </div>
            ) : (
              <div className="flex items-center gap-2 text-caption text-ink-soft">
                <Info className="size-4 shrink-0" aria-hidden="true" />
                <span>{t('admin.import.modeAlwaysUpdate')}</span>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-4 border-t border-line pt-5">
            <Field label={t('admin.import.fileLabel')} htmlFor={`${idPrefix}-file`}>
              <input
                ref={fileInputRef}
                id={`${idPrefix}-file`}
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
                className="sr-only"
              />
              {selectedFile ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line-strong bg-surface-sunken px-4 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-action-soft text-on-action-soft">
                      <Check className="size-4" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-body font-medium text-ink">{selectedFile.name}</p>
                      <p className="text-caption text-ink-soft">
                        {formatFileSize(selectedFile.size)}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      {t('admin.import.changeFile')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      leadingIcon={<X className="size-4" />}
                      onClick={clearSelectedFile}
                    >
                      {t('admin.import.clearFile')}
                    </Button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault()
                    setIsDragging(true)
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault()
                    setIsDragging(false)
                    handleFileChange(e.dataTransfer.files?.[0] ?? null)
                  }}
                  className={cn(
                    'flex w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-card border-2 border-dashed px-4 py-6 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2',
                    isDragging
                      ? 'border-action bg-action-soft'
                      : 'border-line-strong bg-surface-sunken/60 hover:border-action hover:bg-surface-hover',
                  )}
                >
                  <span className="flex size-10 items-center justify-center rounded-full bg-surface text-ink-brand shadow-pill">
                    <Upload className="size-5" aria-hidden="true" />
                  </span>
                  <span className="text-body font-medium text-ink">
                    {t('admin.import.dropzoneTitle')}
                  </span>
                  <span className="text-caption text-ink-soft">
                    {t('admin.import.dropzoneHint')}
                  </span>
                </button>
              )}
            </Field>

            <Field label={t('admin.import.orPasteLabel')} htmlFor={`${idPrefix}-paste`}>
              <textarea
                id={`${idPrefix}-paste`}
                rows={5}
                disabled={largeFileName !== null}
                placeholder={
                  largeFileName !== null
                    ? t('admin.import.largeFileLoaded', { name: largeFileName })
                    : t('admin.import.pastePlaceholder')
                }
                value={largeFileName !== null ? '' : csvText}
                onChange={(e) => {
                  setLargeFileName(null)
                  setSelectedFile(null)
                  if (fileInputRef.current) fileInputRef.current.value = ''
                  setCsvText(e.target.value)
                }}
                className="w-full resize-y rounded-control border border-line-input bg-surface p-3 font-mono text-caption text-ink placeholder:text-ink-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:text-ink-disabled"
              />
            </Field>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <p className="text-caption text-ink-soft">
              {hasCsvInput
                ? t('admin.import.readyRowsHint', { count: dataRowCount })
                : t('admin.import.emptyInputHint')}
            </p>
            <Button
              type="button"
              loading={previewMut.isPending}
              disabled={!hasCsvInput}
              leadingIcon={<Upload className="size-4" />}
              onClick={handlePreview}
            >
              {t('admin.import.runPreview')}
            </Button>
          </div>
        </Card>
      ) : null}

      {stepIndex === 1 && report ? (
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
      ) : null}

      {stepIndex === 2 && commitResult ? (
        <Card padding="admin" className="flex flex-col items-center gap-4 py-8 text-center">
          <div className="flex size-12 items-center justify-center rounded-full bg-success-soft text-success-ink">
            <Check className="size-6" aria-hidden="true" />
          </div>
          <div className="flex flex-col gap-1">
            <h3 className="text-h2 font-semibold text-ink">{t('admin.import.doneTitle')}</h3>
            <p aria-live="polite" className="text-body text-ink-soft">
              {commitResult.versionBumped
                ? t('admin.import.doneVersionBumped')
                : t('admin.import.doneNoChanges')}
            </p>
          </div>
          {commitResult.autoCodes && commitResult.autoCodes.length > 0 ? (
            <div className="flex w-full max-w-md flex-col gap-2 text-left">
              <h4 className="text-body font-semibold text-ink">{t('admin.import.autoCodesTitle')}</h4>
              <ul className="max-h-64 divide-y divide-line overflow-y-auto rounded-sm border border-line">
                {commitResult.autoCodes.map((c) => (
                  <li key={c.code} className="px-3 py-2 text-caption text-ink">
                    {t('admin.import.autoCodeItem', { name: c.name, code: c.code })}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <Button
            type="button"
            onClick={() => {
              setCommitResult(null)
              setReport(null)
              setModeError(null)
              clearSelectedFile()
            }}
          >
            {t('admin.import.startAnother')}
          </Button>
        </Card>
      ) : null}
    </div>
  )
}
