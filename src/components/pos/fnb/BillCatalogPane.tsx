import { useTranslation } from 'react-i18next'
import { CategoryTabs } from '~/components/pos/sell/CategoryTabs'
import { ProductGrid } from '~/components/pos/sell/ProductGrid'
import { SearchBar } from '~/components/pos/sell/SearchBar'
import type { SellCatalogItem } from '~/components/pos/sell/types'
import { Button } from '~/components/ui/Button'
import { CircleAlert } from '~/components/ui/icons'
import type { useBillDetailData } from './useBillDetailData'

export interface BillCatalogPaneProps {
  errorBanner: string | null
  onBack: () => void
  searchQuery: string
  setSearchQuery: (query: string) => void
  categories: ReturnType<typeof useBillDetailData>['categories']
  selectedCategoryId: string | null
  setSelectedCategoryId: (categoryId: string | null) => void
  visibleGridItems: SellCatalogItem[]
  handleSelectProduct: (item: SellCatalogItem) => Promise<void>
}

/** Product picker beside the bill panel. */
export function BillCatalogPane({
  errorBanner,
  onBack,
  searchQuery,
  setSearchQuery,
  categories,
  selectedCategoryId,
  setSelectedCategoryId,
  visibleGridItems,
  handleSelectProduct,
}: BillCatalogPaneProps) {
  const { t } = useTranslation()

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-3">
      {errorBanner ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-card bg-warning-soft px-3 py-2 text-body-sm font-medium text-warning-ink"
        >
          <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
          <span>{errorBanner}</span>
        </div>
      ) : null}

      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onBack}
        >
          {t('pos.bill.backToTables')}
        </Button>
        <div className="min-w-0 flex-1">
          <SearchBar
            value={searchQuery}
            onChange={setSearchQuery}
            onSubmitSearch={() => {}}
          />
        </div>
      </div>

      <CategoryTabs
        categories={categories}
        selectedCategoryId={selectedCategoryId}
        onSelect={setSelectedCategoryId}
      />

      <div className="min-h-0 flex-1 overflow-y-auto">
        <ProductGrid
          items={visibleGridItems}
          searchQuery={searchQuery}
          onSelectItem={(it) => void handleSelectProduct(it)}
        />
      </div>
    </div>
  )
}
