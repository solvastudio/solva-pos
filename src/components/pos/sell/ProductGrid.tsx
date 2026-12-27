import { memo, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useRememberedScroll } from '~/components/pos/view-memory'
import { ProductCard } from './ProductCard'
import type { SellCatalogItem } from './types'
import { useWindowedGrid } from './useWindowedGrid'

export interface ProductGridProps {
  items: readonly SellCatalogItem[]
  searchQuery: string
  onSelectItem: (item: SellCatalogItem) => void
  /** Catalog still being read: show nothing instead of the empty message. */
  loading?: boolean
  /** Element that scrolls the grid. Without it the grid scrolls inside its own region. */
  scrollParent?: HTMLElement
  /** When set, the scroll position is restored the next time a grid with the same key appears. */
  memoryKey?: string
}

const CARD_ROW_HEIGHT = 128
const GRID_GAP = 12
const CARD_MIN_WIDTH = 140
const MAX_COLUMNS = 5

/** As `repeat(auto-fill, minmax(140px, 1fr))`, capped at 5 columns (DESIGN CMP-22). */
function computeColumns(width: number): number {
  const fit = Math.floor((width + GRID_GAP) / (CARD_MIN_WIDTH + GRID_GAP))
  return Math.min(MAX_COLUMNS, Math.max(1, fit))
}

function ProductGridImpl({
  items,
  searchQuery,
  onSelectItem,
  loading = false,
  scrollParent,
  memoryKey,
}: ProductGridProps) {
  const { t } = useTranslation()
  const [region, setRegion] = useState<HTMLDivElement | null>(null)
  const [content, setContent] = useState<HTMLDivElement | null>(null)
  const [columns, setColumns] = useState(4)
  const [rowHeight, setRowHeight] = useState(CARD_ROW_HEIGHT)

  useEffect(() => {
    if (!region) return
    const updateCols = () => {
      const w = region.clientWidth
      if (w > 0) {
        setColumns(computeColumns(w))
      }
    }
    updateCols()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(updateCols)
    ro.observe(region)
    return () => ro.disconnect()
  }, [region])

  // A larger system font makes cards taller than their nominal height.
  useEffect(() => {
    const height = content?.querySelector('button')?.offsetHeight ?? 0
    if (height > 0) setRowHeight(height)
  }, [content, columns, items])

  const scroller = scrollParent ?? region
  const { startIndex, endIndex, totalHeight, paddingTop } = useWindowedGrid(scroller, content, {
    totalItems: items.length,
    columns,
    rowHeight,
    gap: GRID_GAP,
    overscanRows: 2,
  })

  useRememberedScroll(memoryKey, scroller, items.length > 0)

  if (items.length === 0) {
    if (loading) return <div className="flex-1" />
    return (
      <div className="flex flex-1 items-center justify-center rounded-card border border-dashed border-line bg-surface p-8 text-center text-body text-ink-soft">
        {searchQuery.trim()
          ? t('pos.sell.emptySearch', { query: searchQuery.trim() })
          : t('pos.sell.emptyCatalog')}
      </div>
    )
  }

  const visibleSlice = items.slice(startIndex, endIndex)

  return (
    <div
      ref={setRegion}
      role="region"
      aria-label={t('pos.sell.gridAria')}
      className={scrollParent ? 'pr-1' : 'min-h-0 flex-1 overflow-y-auto pr-1'}
    >
      <div ref={setContent} style={{ height: `${totalHeight}px`, paddingTop: `${paddingTop}px` }}>
        <div
          className="grid gap-3"
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        >
          {visibleSlice.map((item) => (
            <ProductCard
              key={item.product.id}
              item={item}
              onSelect={onSelectItem}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

/** Memoized so cart changes in the parent do not re-render the windowed grid. */
export const ProductGrid = memo(ProductGridImpl)
