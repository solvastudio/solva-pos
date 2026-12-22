import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useTranslate } from '~/hooks/use-translate'
import { Stepper, useToast } from '~/components/ui'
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
import { ImportDoneStep } from './ImportDoneStep'
import { ImportPreviewStep } from './ImportPreviewStep'
import { ImportSelectStep } from './ImportSelectStep'
import { triggerDownload } from './trigger-download'

const LARGE_TEXTAREA_BYTES = 500 * 1024

const CATALOG_TEMPLATE = [
  CATALOG_CSV_COLUMNS.join(','),
  'Minuman,KP-100,Kopi Aren,MENU_FNB,pcs,KP-100,,8991001000002|8991001000026,18000,Y,Y,N,Y',
  'Pakaian,KA-200,Kaos Polos,RETAIL,pcs,KA-200-S,Ukuran S,8991001000019,75000,Y,Y,N,Y',
].join('\n')

export interface ImportWizardProps {
  tenantSlug: string
  /** Holds `catalog.import`: the "catalog" and "uom" CSV kinds are offered. */
  canImportCatalog: boolean
  /** Holds `catalog.export`: enables dynamic templates for UOM, price, and availability. */
  canExport?: boolean
  /** The tenant allows F&B features: the "recipe" CSV kind is offered. */
  allowFnb?: boolean
}

export function ImportWizard({
  tenantSlug,
  canImportCatalog,
  canExport = true,
  allowFnb = false,
}: ImportWizardProps) {
  const { t } = useTranslation()
  const translate = useTranslate()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const toast = useToast()
  const queryClient = useQueryClient()

  const [kind, setKind] = useState<ImportKind>(canImportCatalog ? 'catalog' : 'price')
  // No default mode: the user must choose one before the preview (BR-CAT-037 item 2).
  const [mode, setMode] = useState<ImportMode | null>(null)
  const [modeError, setModeError] = useState<string | null>(null)
  // Always off by default (BR-CAT-062).
  const [generateBarcodes, setGenerateBarcodes] = useState(false)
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
  const supportsBarcodes = kind === 'catalog' || kind === 'uom'

  const previewMut = useMutation({
    retry: 0,
    mutationFn: () =>
      previewImportFn({
        data: {
          kind,
          csvText,
          fileName,
          ...(supportsMode && mode ? { mode } : {}),
          ...(supportsBarcodes && generateBarcodes ? { generateBarcodes: true } : {}),
        },
      }),
    onSuccess: (res) => {
      if (!res.ok) {
        setErrorMsg(translate(res.errorKey, res.errorParams))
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
        setErrorMsg(translate(res.errorKey, res.errorParams))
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
      queryClient.invalidateQueries({ queryKey: ['catalog', tenantSlug, 'recipe'] })
      toast.show({ tone: 'success', message: t('admin.import.doneTitle') })
    },
    onError: (err) => {
      setConfirmOpen(false)
      setErrorMsg(err.message)
    },
  })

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
        <ImportSelectStep
          canImportCatalog={canImportCatalog}
          canExport={canExport}
          allowFnb={allowFnb}
          kind={kind}
          setKind={setKind}
          mode={mode}
          setMode={setMode}
          supportsMode={supportsMode}
          supportsBarcodes={supportsBarcodes}
          generateBarcodes={generateBarcodes}
          setGenerateBarcodes={setGenerateBarcodes}
          modeError={modeError}
          setModeError={setModeError}
          setErrorMsg={setErrorMsg}
          modeGroupRef={modeGroupRef}
          fileInputRef={fileInputRef}
          selectedFile={selectedFile}
          setSelectedFile={setSelectedFile}
          isDragging={isDragging}
          setIsDragging={setIsDragging}
          largeFileName={largeFileName}
          setLargeFileName={setLargeFileName}
          csvText={csvText}
          setCsvText={setCsvText}
          templateBusy={templateBusy}
          previewMut={previewMut}
          handleDownloadTemplate={handleDownloadTemplate}
          handleFileChange={handleFileChange}
          clearSelectedFile={clearSelectedFile}
          handlePreview={handlePreview}
        />
      ) : null}

      {stepIndex === 1 && report ? (
        <ImportPreviewStep
          report={report}
          fileName={fileName}
          setReport={setReport}
          setErrorMsg={setErrorMsg}
          confirmOpen={confirmOpen}
          setConfirmOpen={setConfirmOpen}
          commitMut={commitMut}
        />
      ) : null}

      {stepIndex === 2 && commitResult ? (
        <ImportDoneStep
          commitResult={commitResult}
          onStartAnother={() => {
            setCommitResult(null)
            setReport(null)
            setModeError(null)
            setGenerateBarcodes(false)
            clearSelectedFile()
          }}
        />
      ) : null}
    </div>
  )
}
