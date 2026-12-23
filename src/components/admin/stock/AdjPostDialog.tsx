import { useTranslation } from 'react-i18next'
import { Button, Dialog } from '~/components/ui'
import { useLang } from '~/hooks/use-lang'
import { formatMoney, toMoney, type LocaleId } from '~/lib/kernel'
import type { AdjPostResultView } from './stock-doc-types'

function formatSignedMoney(amount: number, locale: LocaleId): string {
  const formatted = formatMoney(toMoney(amount), locale)
  return amount > 0 ? `+${formatted}` : formatted
}

export interface AdjPostDialogProps {
  preview: AdjPostResultView | null
  canViewCost: boolean
  posting: boolean
  onClose: () => void
  onConfirm: (id: string) => void
}

/** Confirmation before posting, with the value impact for those allowed to see cost. */
export function AdjPostDialog({ preview, canViewCost, posting, onClose, onConfirm }: AdjPostDialogProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  return (
    <Dialog
      open={preview !== null}
      onOpenChange={(open) => !open && onClose()}
      title={t('admin.stock.adj.postTitle')}
      size="sm"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="md" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            size="md"
            loading={posting}
            onClick={() => preview && onConfirm(preview.id)}
          >
            {t('admin.stock.adj.postAction')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-2 text-body-sm">
        {canViewCost && preview?.totalValueDelta !== null && preview?.totalValueDelta !== undefined ? (
          <div className="flex justify-between">
            <span>{t('admin.stock.adj.valueImpact')}</span>
            <span className="font-mono font-semibold tabular-nums">
              {formatSignedMoney(preview.totalValueDelta, locale)}
            </span>
          </div>
        ) : null}
      </div>
    </Dialog>
  )
}
