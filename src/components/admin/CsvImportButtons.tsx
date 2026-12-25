import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Download, Upload } from '~/components/ui'

export interface CsvImportButtonsProps {
  onTemplate: () => void
  onFile: (file: File) => void
  importing: boolean
}

/** "Download template" and "Import CSV" buttons with their hidden file input. */
export function CsvImportButtons({ onTemplate, onFile, importing }: CsvImportButtonsProps) {
  const { t } = useTranslation()
  const fileRef = useRef<HTMLInputElement>(null)
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        type="button"
        variant="secondary"
        size="md"
        leadingIcon={<Download className="size-4" aria-hidden="true" />}
        onClick={onTemplate}
      >
        {t('admin.stock.csv.template')}
      </Button>
      <Button
        type="button"
        variant="secondary"
        size="md"
        loading={importing}
        leadingIcon={<Upload className="size-4" aria-hidden="true" />}
        onClick={() => fileRef.current?.click()}
      >
        {t('admin.stock.csv.import')}
      </Button>
      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv"
        aria-label={t('admin.stock.csv.import')}
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) onFile(file)
          // Allows picking the same file again after fixing it.
          e.target.value = ''
        }}
      />
    </div>
  )
}
