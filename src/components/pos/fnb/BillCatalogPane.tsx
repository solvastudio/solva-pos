import { usePosMain } from '~/components/pos/shell/shell-slots'
import { usePhoneLayout } from '~/hooks/use-layout'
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
  /** Enter in the search field: a typed barcode or the only result goes to the bill. */
  onSubmitSearch: () => void
  categories: ReturnType<typeof useBillDetailData>['categories']
  selectedCategoryId: string | null
  setSelectedCategoryId: (categoryId: string | null) => void
  visibleGridItems: SellCatalogItem[]
  handleSelectProduct: (item: SellCatalogItem) => void
  loading: boolean
  /** The row holding the search field, watched for the floating search button (phone). */
  searchAreaRef?: (element: HTMLDivElement | null) => void
  /** Tap on the search field (phone): opens full-screen search. */
  onActivateSearch?: () => void
}

/** Product picker beside the bill panel. */
export function BillCatalogPane({
  errorBanner,
  onBack,
  searchQuery,
  setSearchQuery,
  onSubmitSearch,
  categories,
  selectedCategoryId,
  setSelectedCategoryId,
  visibleGridItems,
  handleSelectProduct,
  loading,
  searchAreaRef,
  onActivateSearch,
}: BillCatalogPaneProps) {
  const { t } = useTranslation()
  const phone = usePhoneLayout()
  const main = usePosMain()

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-3 phone:min-h-auto phone:flex-auto">
      {errorBanner ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-card bg-warning-soft px-3 py-2 text-body-sm font-medium text-warning-ink phone:sticky phone:top-0 phone:z-sticky"
        >
          <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
          <span>{errorBanner}</span>
        </div>
      ) : null}

      <div ref={searchAreaRef} className="flex items-center gap-2">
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
            onSubmitSearch={onSubmitSearch}
            onActivate={onActivateSearch}
          />
        </div>
      </div>

      <CategoryTabs
        categories={categories}
        selectedCategoryId={selectedCategoryId}
        onSelect={setSelectedCategoryId}
      />

      <ProductGrid
        items={visibleGridItems}
        searchQuery={searchQuery}
        onSelectItem={handleSelectProduct}
        loading={loading}
        scrollParent={phone && main ? main : undefined}
      />
    </div>
  )
}
