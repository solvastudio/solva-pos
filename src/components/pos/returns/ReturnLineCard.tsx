import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { FieldError } from '~/components/ui/Field'
import { QtyInput } from '~/components/ui/QtyInput'
import { Segmented } from '~/components/ui/Segmented'
import { Minus, Plus } from '~/components/ui/icons'
import type { ReturnDisposition } from '~/lib/contracts'
import { cmpQty, formatQtyText, parseQty } from '~/lib/kernel'
import type { NormalizedLine } from '~/pos/domain/return-source'

export interface ReturnLineCardProps {
  line: NormalizedLine
  inputId: string
  /** Shown after a submit attempt; an empty string marks the field without text. */
  error?: string
  qtyDraft: string
  disposition: ReturnDisposition
  eligibilityOk: boolean
  onStep: (delta: number) => void
  onQtyChange: (value: string) => void
  onDispositionChange: (value: ReturnDisposition) => void
}

/** One returnable sale line: quantity stepper plus restock/discard choice. */
export function ReturnLineCard({
  line,
  inputId,
  error,
  qtyDraft,
  disposition,
  eligibilityOk,
  onStep,
  onQtyChange,
  onDispositionChange,
}: ReturnLineCardProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const exhausted = cmpQty(parseQty(line.remainingQty), parseQty('0')) <= 0
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-label font-semibold text-ink">{line.itemName}</p>
          <p className="text-caption text-ink-soft">
            {t('pos.return.lineSoldLabel', {
              sold: `${formatQtyText(line.soldQty, locale)} ${line.uomCode}`,
              returned: formatQtyText(line.returnedQty, locale),
              remaining: `${formatQtyText(line.remainingQty, locale)} ${line.uomCode}`,
            })}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={exhausted || !eligibilityOk}
            aria-label={`${t('pos.return.qtyReturnLabel')} -`}
            onClick={() => onStep(-1)}
          >
            <Minus className="size-4" />
          </Button>
          <QtyInput
            id={inputId}
            className="w-24"
            disabled={exhausted || !eligibilityOk}
            invalid={error !== undefined}
            value={qtyDraft}
            ariaLabel={`${t('pos.return.qtyReturnLabel')} ${line.itemName}`}
            onChange={(next) => onQtyChange(next)}
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={exhausted || !eligibilityOk}
            aria-label={`${t('pos.return.qtyReturnLabel')} +`}
            onClick={() => onStep(1)}
          >
            <Plus className="size-4" />
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-caption text-ink-soft">
          {t('pos.return.dispositionLabel')}
        </span>
        <Segmented
          ariaLabel={`${t('pos.return.dispositionLabel')} ${line.itemName}`}
          size="sm"
          value={disposition}
          onChange={(v) => onDispositionChange(v as ReturnDisposition)}
          options={[
            { value: 'KEMBALI_STOK', label: t('pos.return.dispositionRestock') },
            { value: 'BUANG', label: t('pos.return.dispositionDiscard') },
          ]}
        />
      </div>

      {error ? <FieldError>{error}</FieldError> : null}
    </Card>
  )
}
