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
    isActive,
    setIsActive,
    hasVariants,
    setHasVariants,
    draftAttrs,
    setDraftAttrs,
  }
}
