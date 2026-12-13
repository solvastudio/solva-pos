import { useState } from 'react'
import type { AdminProductDetail, ProductType } from '~/modules/catalog/shared'

export interface DraftAttribute {
  id: string
  name: string
  valuesRaw: string
}

/** Why the variant draft cannot be saved, and which input to mark. */
export interface VariantProblem {
  message: string
  input: 'name' | 'values'
  /** Index of the row at fault; null when all rows share it (too many combinations). */
  row: number | null
}

/**
 * The input that is still missing: a row with only a name or only values, or the first name when
 * no row is filled at all. Rows left completely empty are fine.
 */
export function findIncompleteDraft(
  draftAttrs: readonly DraftAttribute[],
): Pick<VariantProblem, 'input' | 'row'> | null {
  const filled = draftAttrs.map((a) => ({
    name: a.name.trim() !== '',
    values: a.valuesRaw.split(',').some((v) => v.trim() !== ''),
  }))
  const half = filled.findIndex((f) => f.name !== f.values)
  if (half >= 0) return { row: half, input: filled[half]!.name ? 'values' : 'name' }
  return filled.some((f) => f.name) ? null : { row: 0, input: 'name' }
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

/** Editable product fields of the form, initialised from the loaded product (or empty for required selects). */
export function useProductFormFields(prod: AdminProductDetail['product'] | null) {
  const [name, setName] = useState(prod?.name ?? '')
  const [code, setCode] = useState(prod?.code ?? '')
  const [categoryId, setCategoryId] = useState(prod?.categoryId ?? '')
  const [productType, setProductType] = useState<ProductType>(prod?.productType ?? 'RETAIL')
  const [baseUomId, setBaseUomId] = useState(prod?.baseUomId ?? '')
  const [barcode, setBarcode] = useState('')
  const [trackStock, setTrackStock] = useState(prod?.trackStock ?? true)
  const [taxable, setTaxable] = useState(prod?.taxable ?? true)
  const [taxCode, setTaxCode] = useState<'' | 'PPN' | 'PB1'>(prod?.taxCode ?? '')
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
    taxCode,
    setTaxCode,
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

export interface ProductFormValues {
  name: string
  code: string
  categoryId: string
  productType: ProductType
  baseUomId: string
  barcode: string
  trackStock: boolean
  taxable: boolean
  taxCode: '' | 'PPN' | 'PB1'
  isOpenPrice: boolean
  isSellable: boolean
  isActive: boolean
  hasVariants: boolean
  draftAttrs: readonly DraftAttribute[]
}

/**
 * True when the Info form holds changes that were not saved. For a stored product it compares with
 * that product; for a new product it compares with the empty form (the generated code only counts
 * once the user typed one).
 */
export function isProductFormDirty(
  prod: AdminProductDetail['product'] | null,
  values: ProductFormValues,
  codeTouched: boolean,
): boolean {
  if (prod) {
    return (
      values.name.trim() !== prod.name ||
      values.code.trim() !== prod.code ||
      values.categoryId !== (prod.categoryId ?? '') ||
      values.productType !== prod.productType ||
      values.baseUomId !== (prod.baseUomId ?? '') ||
      values.trackStock !== prod.trackStock ||
      values.taxable !== prod.taxable ||
      values.taxCode !== (prod.taxCode ?? '') ||
      values.isOpenPrice !== prod.isOpenPrice ||
      values.isSellable !== prod.isSellable ||
      values.isActive !== prod.isActive
    )
  }
  return (
    values.name.trim() !== '' ||
    (codeTouched && values.code.trim() !== '') ||
    values.categoryId !== '' ||
    values.baseUomId !== '' ||
    values.productType !== 'RETAIL' ||
    values.barcode.trim() !== '' ||
    !values.trackStock ||
    !values.taxable ||
    values.taxCode !== '' ||
    values.isOpenPrice ||
    !values.isSellable ||
    !values.isActive ||
    values.hasVariants ||
    values.draftAttrs.some((a) => a.name.trim() !== '' || a.valuesRaw.trim() !== '')
  )
}
