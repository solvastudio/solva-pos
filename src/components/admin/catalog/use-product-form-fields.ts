import { useState } from 'react'
import type {
  AdminProductDetail,
  CategoryView,
  ProductType,
  UomView,
} from '~/modules/catalog/shared'

export interface DraftAttribute {
  id: string
  name: string
  valuesRaw: string
}

/** Trims draft attributes and splits their comma-separated values; drops attributes without a name or any value. */
export function parseDraftAttributes(
  draftAttrs: readonly DraftAttribute[],
): Array<{ id: string; name: string; values: string[] }> {
  return draftAttrs
    .map((a) => ({
      id: a.id,
      name: a.name.trim(),
      values: a.valuesRaw
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean),
    }))
    .filter((a) => a.name.length > 0 && a.values.length > 0)
}

/** Editable product fields of the form, initialised from the loaded product (or sensible defaults). */
export function useProductFormFields(
  prod: AdminProductDetail['product'] | null,
  categories: readonly CategoryView[],
  uoms: readonly UomView[],
) {
  const [name, setName] = useState(prod?.name ?? '')
  const [code, setCode] = useState(prod?.code ?? '')
  const [categoryId, setCategoryId] = useState(prod?.categoryId ?? categories[0]?.id ?? '')
  const [productType, setProductType] = useState<ProductType>(prod?.productType ?? 'RETAIL')
  const [baseUomId, setBaseUomId] = useState(prod?.baseUomId ?? uoms[0]?.id ?? '')
  const [barcode, setBarcode] = useState('')
  const [trackStock, setTrackStock] = useState(prod?.trackStock ?? true)
  const [taxable, setTaxable] = useState(prod?.taxable ?? true)
  const [isOpenPrice, setIsOpenPrice] = useState(prod?.isOpenPrice ?? false)
  const [isSellable, setIsSellable] = useState(prod?.isSellable ?? true)
  const [isActive, setIsActive] = useState(prod?.isActive ?? true)
  const [hasVariants, setHasVariants] = useState(prod?.hasVariants ?? false)
  const [draftAttrs, setDraftAttrs] = useState<DraftAttribute[]>([
    { id: 'attr-1', name: '', valuesRaw: '' },
  ])

  return {
    name,
    setName,
    code,
    setCode,
    categoryId,
    setCategoryId,
    productType,
    setProductType,
    baseUomId,
    setBaseUomId,
    barcode,
    setBarcode,
    trackStock,
    setTrackStock,
    taxable,
    setTaxable,
    isOpenPrice,
    setIsOpenPrice,
    isSellable,
    setIsSellable,
    isActive,
    setIsActive,
    hasVariants,
    setHasVariants,
    draftAttrs,
    setDraftAttrs,
  }
}
