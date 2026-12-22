import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { keepSearchSelected } from '~/components/admin/MatrixControls'
import { Button, Input, Search, Select } from '~/components/ui'
import type { LabelSearch } from '~/lib/filters/catalog'
import { categoriesQueryOptions } from '~/queries/catalog.queries'

export interface LabelFilterBarProps {
  tenantSlug: string
  filters: LabelSearch
  /** Text in the search box; owned by the panel because "fill quantity" uses it before Enter. */
  searchDraft: string
  onSearchDraftChange: (value: string) => void
  onChange: (patch: Partial<LabelSearch>) => void
}

/** Same filters as the product list (BR-CAT-063). */
export function LabelFilterBar({
  tenantSlug,
  filters,
  searchDraft,
  onSearchDraftChange,
  onChange,
}: LabelFilterBarProps) {
  const { t } = useTranslation()
  const { data: categories = [] } = useQuery(categoriesQueryOptions(tenantSlug))

  const catMap = new Map(categories.map((c) => [c.id, c]))
  const categoryOptions = [
    { value: '', label: t('admin.catalog.allCategories') },
    ...categories.map((c) => {
      const parent = c.parentId ? catMap.get(c.parentId) : null
      return { value: c.id, label: parent ? `${parent.name} > ${c.name}` : c.name }
    }),
  ]

  return (
    <div className="grid grid-cols-1 items-center gap-3 md:grid-cols-5">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onChange({ q: searchDraft.trim() || undefined })
          keepSearchSelected(e.currentTarget)
        }}
        className="flex items-center gap-2 md:col-span-2"
      >
        <Input
          type="search"
          maxLength={100}
          value={searchDraft}
          aria-label={t('admin.labels.searchLabel')}
          placeholder={t('admin.labels.searchLabel')}
          onChange={(e) => onSearchDraftChange(e.target.value)}
          className="min-w-0 flex-1"
        />
        <Button type="submit" variant="secondary" aria-label={t('common.search')}>
          <Search className="size-4" />
        </Button>
      </form>
      <Select
        value={filters.categoryId ?? ''}
        onValueChange={(v) => onChange({ categoryId: v || undefined })}
        ariaLabel={t('admin.catalog.categoryFilterLabel')}
        options={categoryOptions}
      />
      <Select
        value={filters.type}
        onValueChange={(v) => onChange({ type: v as LabelSearch['type'] })}
        ariaLabel={t('admin.catalog.typeFilterLabel')}
        options={[
          { value: 'ALL', label: t('admin.catalog.typeAll') },
          { value: 'RETAIL', label: t('admin.catalog.typeRETAIL') },
          { value: 'MENU_FNB', label: t('admin.catalog.typeMENU_FNB') },
        ]}
      />
      <Select
        value={filters.sellable}
        onValueChange={(v) => onChange({ sellable: v as LabelSearch['sellable'] })}
        ariaLabel={t('admin.catalog.sellableFilterLabel')}
        options={[
          { value: 'ALL', label: t('admin.catalog.sellableALL') },
          { value: 'YES', label: t('admin.catalog.sellableYES') },
          { value: 'NO', label: t('admin.catalog.sellableNO') },
        ]}
      />
    </div>
  )
}
