import { useId, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Button,
  Card,
  Check,
  Checkbox,
  Download,
  Field,
  FieldError,
  Info,
  Radio,
  Select,
  Upload,
  X,
} from '~/components/ui'
import { cn } from '~/lib/cn'
import type { ImportKind, ImportMode } from '~/modules/catalog/shared'

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export interface ImportSelectStepProps {
  canImportCatalog: boolean
  canExport: boolean
  allowFnb: boolean
  kind: ImportKind
  setKind: (kind: ImportKind) => void
  mode: ImportMode | null
  setMode: (mode: ImportMode) => void
  supportsMode: boolean
  supportsBarcodes: boolean
  generateBarcodes: boolean
  setGenerateBarcodes: (checked: boolean) => void
  modeError: string | null
  setModeError: (message: string | null) => void
  setErrorMsg: (message: string | null) => void
  modeGroupRef: RefObject<HTMLDivElement | null>
  fileInputRef: RefObject<HTMLInputElement | null>
  selectedFile: { name: string; size: number } | null
  setSelectedFile: (file: null) => void
  isDragging: boolean
  setIsDragging: (dragging: boolean) => void
  largeFileName: string | null
  setLargeFileName: (name: string | null) => void
  csvText: string
  setCsvText: (text: string) => void
  templateBusy: boolean
  previewMut: { isPending: boolean }
  handleDownloadTemplate: () => void
  handleFileChange: (file: File | null) => void
  clearSelectedFile: () => void
  handlePreview: () => void
}

/** Step 1 of the import wizard: kind, mode and CSV input. */
export function ImportSelectStep({
  canImportCatalog,
  canExport,
  allowFnb,
  kind,
  setKind,
  mode,
  setMode,
  supportsMode,
  supportsBarcodes,
  generateBarcodes,
  setGenerateBarcodes,
  modeError,
  setModeError,
  setErrorMsg,
  modeGroupRef,
  fileInputRef,
  selectedFile,
  setSelectedFile,
  isDragging,
  setIsDragging,
  largeFileName,
  setLargeFileName,
  csvText,
  setCsvText,
  templateBusy,
  previewMut,
  handleDownloadTemplate,
  handleFileChange,
  clearSelectedFile,
  handlePreview,
}: ImportSelectStepProps) {
  const { t } = useTranslation()
  const idPrefix = useId()
  const hasCsvInput = csvText.trim().length > 0
  const dataRowCount = hasCsvInput ? Math.max(0, csvText.trim().split(/\r?\n/).length - 1) : 0

  return (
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
                        ...(allowFnb ? [{ value: 'recipe', label: t('admin.import.kindRecipe') }] : []),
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
            {kind === 'recipe' ? (
              <p className="text-caption text-ink-soft">{t('admin.import.recipeGuide')}</p>
            ) : null}
            {supportsBarcodes ? (
              <div className="flex flex-col gap-1 border-t border-line pt-3">
                <Checkbox
                  label={t('admin.import.generateBarcodesLabel')}
                  checked={generateBarcodes}
                  onCheckedChange={setGenerateBarcodes}
                />
                <p className="text-caption text-ink-soft">{t('admin.import.generateBarcodesGuide')}</p>
              </div>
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
  )
}
