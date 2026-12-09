import { useTranslation } from 'react-i18next'
import { TriangleAlert } from '~/components/ui'
import type { ProductNameMatches } from '~/modules/catalog/shared'

/** Soft warning under the name field (not an error; it never blocks saving, BR-CAT-050). */
export function ProductNameWarning({ matches }: { matches: ProductNameMatches | null }) {
  const { t } = useTranslation()
  if (!matches || matches.total === 0 || matches.firstCode === null) return null
  const text =
    matches.total === 1
      ? t('admin.catalog.nameDuplicateOne', { code: matches.firstCode })
      : t('admin.catalog.nameDuplicateMany', { code: matches.firstCode, count: matches.total - 1 })
  return (
    <div
      role="status"
      className="flex items-start gap-1.5 rounded-sm border border-warning-line bg-warning-soft p-2 text-body-sm text-warning-ink"
    >
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{text}</span>
    </div>
  )
}
