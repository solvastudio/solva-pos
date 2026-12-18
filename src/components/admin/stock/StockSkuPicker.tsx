import { useTranslation } from 'react-i18next'
import { SkuPickerDialog } from '~/components/admin/SkuPickerDialog'
import { lookupStockBarcodeFn, searchStockSkusFn } from '~/functions/inventory/stock-read.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import type { SkuPickerOption } from '~/modules/catalog/shared'
import { stockSkuSearchKey } from '~/queries/stock.queries'

export interface StockSkuPickerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** True: tick several items to add (multi). False: pick the one item of a line (single). */
  adding: boolean
  /** Single mode only: the line already has an item, so the dialog says "Change item" instead of "Choose item". */
  replacingFilled?: boolean
  /** SKUs already on the form; they get an "already added" badge but stay pickable. */
  takenSkuIds: ReadonlySet<string>
  /** Multi mode only: how many more lines the document accepts. */
  remainingLines?: number
  /** Outlet used to scope the barcode lookup that records an unknown scan. */
  outletId?: string
  onConfirm: (picked: SkuPickerOption[]) => void
}

/** Item picker shared by the stock document forms (receipt, adjustment, opening balance, transfer). */
export function StockSkuPicker({
  open,
  onOpenChange,
  adding,
  replacingFilled = false,
  takenSkuIds,
  remainingLines,
  outletId,
  onConfirm,
}: StockSkuPickerProps) {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const title = adding
    ? t('admin.skuPicker.titleStock')
    : replacingFilled
      ? t('admin.skuPicker.titleReplace')
      : t('admin.stock.chooseItem')

  return (
    <SkuPickerDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      mode={adding ? 'multi' : 'single'}
      queryKey={stockSkuSearchKey(slug, 'STOCK')}
      fetchPage={({ search, offset }) => searchStockSkusFn({ data: { kind: 'STOCK', search, offset } })}
      takenSkuIds={takenSkuIds}
      maxSelectable={adding ? remainingLines : undefined}
      onConfirm={onConfirm}
      onUnknownScan={(barcode) => {
        // The lookup records the barcode in the unknown-barcodes list as a side effect.
        void lookupStockBarcodeFn({ data: { barcode, ...(outletId ? { outletId } : {}) } }).catch(() => undefined)
      }}
    />
  )
}
