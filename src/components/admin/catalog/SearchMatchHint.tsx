import { useTranslation } from 'react-i18next'
import { Chip } from '~/components/ui'
import type { ProductSearchMatch } from '~/modules/catalog/shared'
import { matchHintParts } from './search-match'

export interface SearchMatchHintProps {
  match: ProductSearchMatch | null
  /** Product code already visible in the row; the SKU part is dropped when it is the same. */
  productCode: string
}

/** One small line "Cocok: SKU · barcode · unit" under the product code (BR-CAT-057). */
export function SearchMatchHint({ match, productCode }: SearchMatchHintProps) {
  const { t } = useTranslation()
  if (!match) return null
  const parts = matchHintParts(match, productCode)
  if (parts.length === 0) return null
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-caption text-ink-soft">
      <span>{t('admin.catalog.matchHint', { detail: parts.join(' · ') })}</span>
      {match.skuIsActive ? null : (
        <Chip status="inactive" size="sm" label={t('admin.catalog.matchHintInactive')} />
      )}
    </span>
  )
}
