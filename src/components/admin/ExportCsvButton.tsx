import { useTranslation } from 'react-i18next'
import { Button, type ButtonProps, Download } from '~/components/ui'

export type ExportCsvButtonProps = Pick<ButtonProps, 'onClick' | 'loading' | 'disabled' | 'size'>

/** Shared CSV export button used across admin toolbars and filter cards. */
export function ExportCsvButton({
  onClick,
  loading = false,
  disabled = false,
  size = 'md',
}: ExportCsvButtonProps) {
  const { t } = useTranslation()
  return (
    <Button
      type="button"
      variant="secondary"
      size={size}
      loading={loading}
      disabled={disabled}
      leadingIcon={<Download className="size-4" aria-hidden="true" />}
      onClick={onClick}
    >
      {t('admin.report.exportCsvButton')}
    </Button>
  )
}
