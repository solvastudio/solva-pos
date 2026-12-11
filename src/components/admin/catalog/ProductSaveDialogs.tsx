import type { AdminProductDetail, ProductType } from '~/modules/catalog/shared'
import {
  DeactivateProductDialog,
  ProductTypeChangeDialog,
  SkuPrefixChangeDialog,
} from './ProductFormDialogs'
import type { ProductSaveFlow } from './use-product-save-flow'

export interface ProductSaveDialogsProps {
  flow: ProductSaveFlow
  detail: AdminProductDetail | null
  /** Values currently typed in the form. */
  code: string
  productType: ProductType
}

/** The confirmations that can appear while saving the Info form. */
export function ProductSaveDialogs({ flow, detail, code, productType }: ProductSaveDialogsProps) {
  const prod = detail?.product ?? null
  return (
    <>
      <DeactivateProductDialog
        open={flow.deactivation.open}
        productName={prod?.name ?? ''}
        loading={flow.deactivation.loading}
        onCancel={flow.deactivation.cancel}
        onConfirm={flow.deactivation.confirm}
      />

      <SkuPrefixChangeDialog
        preview={flow.skuPrefix.preview}
        fromCode={prod?.code ?? ''}
        toCode={code.trim()}
        saving={flow.saving}
        onCancel={flow.skuPrefix.cancel}
        onChoose={flow.skuPrefix.choose}
      />

      <ProductTypeChangeDialog
        open={flow.typeChange.open}
        fromType={prod?.productType ?? null}
        toType={productType}
        recipeItemCount={detail?.recipeItemCount ?? 0}
        modifierGroupLinkCount={detail?.modifierGroupLinkCount ?? 0}
        saving={flow.saving}
        onCancel={flow.typeChange.cancel}
        onConfirm={flow.typeChange.confirm}
      />
    </>
  )
}
