import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Dialog, Radio, useToast } from '~/components/ui'
import type { CsvKind } from '~/modules/catalog/shared'
import {
  buildCatalogExportUrl,
  catalogExportFileName,
  downloadCatalogCsv,
  type CatalogExportFilterParams,
} from './catalog-export'

export interface CatalogExportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  tenantSlug: string
  filter: CatalogExportFilterParams
  allowFnb?: boolean
}

export function CatalogExportDialog({
  open,
  onOpenChange,
  tenantSlug,
  filter,
  allowFnb = false,
}: CatalogExportDialogProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const [kind, setKind] = useState<CsvKind>('catalog')
  const [busy, setBusy] = useState(false)

  async function handleDownload() {
    setBusy(true)
    try {
      const result = await downloadCatalogCsv(
        buildCatalogExportUrl(tenantSlug, kind, filter),
        catalogExportFileName(kind, tenantSlug, new Date()),
      )
      if (result.ok) {
        toast.show({ tone: 'success', message: t('admin.catalog.export.succeeded') })
        onOpenChange(false)
      } else {
        const fallback = t('admin.catalog.export.failed', { code: result.code })
        toast.show({
          tone: 'danger',
          message: result.messageKey ? t(result.messageKey, { defaultValue: fallback }) : fallback,
        })
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next)
      }}
      title={t('admin.catalog.export.dialogTitle')}
      description={t('admin.catalog.export.followsFilter')}
      size="sm"
      dismissible={!busy}
      footer={
        <>
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            {t('common.cancel')}
          </Button>
          <Button type="button" loading={busy} onClick={handleDownload}>
            {t('admin.catalog.export.download')}
          </Button>
        </>
      }
    >
      <Radio
        ariaLabel={t('admin.catalog.export.kindLabel')}
        value={kind}
        disabled={busy}
        onValueChange={(v) => setKind(v as CsvKind)}
        options={[
          { value: 'catalog', label: t('admin.catalog.export.kind.catalog') },
          { value: 'uom', label: t('admin.catalog.export.kind.uom') },
          { value: 'price', label: t('admin.catalog.export.kind.price') },
          { value: 'availability', label: t('admin.catalog.export.kind.availability') },
          ...(allowFnb ? [{ value: 'recipe', label: t('admin.catalog.export.kind.recipe') }] : []),
        ]}
      />
    </Dialog>
  )
}
