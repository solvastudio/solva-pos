import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Input, Search, Select, Switch } from '~/components/ui'
import { categoriesQueryOptions } from '~/queries/catalog.queries'

/** Keeps the search text focused and selected after submit so the next barcode scan replaces it (BR-CAT-056). */
export function keepSearchSelected(form: HTMLFormElement): void {
  const input = form.querySelector('input')
  input?.focus()
  input?.select()
}

export interface MatrixFilterBarProps {
  tenantSlug: string
  /** Search text currently in the URL. */
  q: string | undefined
  categoryId: string | undefined
  searchLabel: string
  toggleLabel: string
  toggleChecked: boolean
  onSearch: (q: string | undefined) => void
  onCategoryChange: (categoryId: string | undefined) => void
  onToggle: (checked: boolean) => void
}

/** Search, category and on/off filter shared by the price and availability matrices. */
export function MatrixFilterBar({
  tenantSlug,
  q,
  categoryId,
  searchLabel,
  toggleLabel,
  toggleChecked,
  onSearch,
  onCategoryChange,
  onToggle,
}: MatrixFilterBarProps) {
  const { t } = useTranslation()
  const [searchDraft, setSearchDraft] = useState(q ?? '')
  // Keep the box in step with the URL when `?q=` changes from outside (menu link, Back).
  useEffect(() => {
    setSearchDraft(q ?? '')
  }, [q])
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
    <div className="grid grid-cols-1 items-center gap-3 md:grid-cols-4">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onSearch(searchDraft.trim() || undefined)
          keepSearchSelected(e.currentTarget)
        }}
        className="flex items-center gap-2 md:col-span-2"
      >
        <Input
          value={searchDraft}
          aria-label={searchLabel}
          placeholder={searchLabel}
          onChange={(e) => setSearchDraft(e.target.value)}
          className="min-w-0 flex-1"
        />
        <Button type="submit" variant="secondary" aria-label={t('common.search')}>
          <Search className="size-4" />
        </Button>
      </form>
      <Select
        value={categoryId ?? ''}
        onValueChange={(v) => onCategoryChange(v || undefined)}
        ariaLabel={t('admin.catalog.categoryFilterLabel')}
        options={categoryOptions}
      />
      <Switch label={toggleLabel} checked={toggleChecked} onCheckedChange={onToggle} />
    </div>
  )
}

export interface MatrixPagerProps {
  page: number
  pageSize: number
  total: number
  onPageChange: (page: number) => void
}

/** Previous/next pager; renders nothing when everything fits on one page. */
export function MatrixPager({ page, pageSize, total, onPageChange }: MatrixPagerProps) {
  const { t } = useTranslation()
  if (total <= pageSize) return null
  return (
    <div className="flex items-center justify-end gap-3">
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={page <= 1}
        onClick={() => onPageChange(page - 1)}
      >
        {t('common.previous')}
      </Button>
      <span className="text-caption text-ink-soft">
        {t('common.pageOf', {
          page,
          totalPages: Math.max(1, Math.ceil(total / pageSize)),
        })}
      </span>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={page * pageSize >= total}
        onClick={() => onPageChange(page + 1)}
      >
        {t('common.next')}
      </Button>
    </div>
  )
}
