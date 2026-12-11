import { useTranslation } from 'react-i18next'
import { Chip, Field, Input, Segmented, Select, Switch } from '~/components/ui'
import type {
  AdminProductDetail,
  CategoryView,
  ProductType,
  UomView,
} from '~/modules/catalog/shared'
import { businessTypeAllowsFnb, type BusinessType } from '~/modules/identity/shared'
import { ProductNameWarning } from './ProductNameWarning'
import type { useProductNameMatches } from './use-product-code-suggestion'
import type { useProductFormFields } from './use-product-form-fields'

export interface ProductInfoFieldsProps {
  idPrefix: string
  fields: ReturnType<typeof useProductFormFields>
  /** The stored product, or null when creating one. */
  prod: AdminProductDetail['product'] | null
  categories: readonly CategoryView[]
  uoms: readonly UomView[]
  businessType: BusinessType
  disabled: boolean
  fieldErrors: Record<string, string>
  nameMatches: ReturnType<typeof useProductNameMatches>
  /** True while the code is still the generated suggestion. */
  codeIsAuto: boolean
  onCodeChange: (code: string) => void
}

/** Name, code, category, unit, type, barcode and on/off switches of the product Info form. */
export function ProductInfoFields({
  idPrefix,
  fields,
  prod,
  categories,
  uoms,
  businessType,
  disabled,
  fieldErrors,
  nameMatches,
  codeIsAuto,
  onCodeChange,
}: ProductInfoFieldsProps) {
  const { t } = useTranslation()
  const {
    name,
    setName,
    code,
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
  } = fields

  const catMap = new Map(categories.map((c) => [c.id, c]))
  const categoryOptions = categories.map((c) => {
    const parent = c.parentId ? catMap.get(c.parentId) : null
    return {
      value: c.id,
      label: parent ? `${parent.name} > ${c.name}` : c.name,
    }
  })

  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Field
            label={t('admin.catalog.nameLabel')}
            htmlFor={`${idPrefix}-name`}
            error={fieldErrors.name}
          >
            <Input
              id={`${idPrefix}-name`}
              value={name}
              invalid={Boolean(fieldErrors.name)}
              onChange={(e) => setName(e.target.value)}
              disabled={disabled}
            />
          </Field>
          <ProductNameWarning matches={nameMatches} />
        </div>
        <Field
          label={t('admin.catalog.codeLabel')}
          htmlFor={`${idPrefix}-code`}
          hint={t(
            (prod?.hasVariants ?? hasVariants)
              ? 'admin.catalog.codeHintVariant'
              : 'admin.catalog.codeHintSingle',
          )}
          labelAddon={
            codeIsAuto && code.trim() ? (
              <Chip status="tag" label={t('admin.catalog.codeAutoChip')} />
            ) : undefined
          }
          error={fieldErrors.code}
        >
          <Input
            id={`${idPrefix}-code`}
            value={code}
            invalid={Boolean(fieldErrors.code)}
            onChange={(e) => onCodeChange(e.target.value)}
            disabled={disabled}
          />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field
          label={t('admin.catalog.categoryLabel')}
          htmlFor={`${idPrefix}-category`}
          error={fieldErrors.categoryId}
        >
          <Select
            id={`${idPrefix}-category`}
            value={categoryId}
            onValueChange={setCategoryId}
            invalid={Boolean(fieldErrors.categoryId)}
            placeholder={t('admin.catalog.selectCategory')}
            options={categoryOptions}
            disabled={disabled}
          />
        </Field>
        <Field
          label={t('admin.catalog.baseUomLabel')}
          htmlFor={`${idPrefix}-base-uom`}
          error={fieldErrors.baseUomId}
        >
          <Select
            id={`${idPrefix}-base-uom`}
            value={baseUomId}
            onValueChange={setBaseUomId}
            invalid={Boolean(fieldErrors.baseUomId)}
            placeholder={t('admin.catalog.selectUom')}
            options={uoms.map((u) => ({ value: u.id, label: `${u.code} — ${u.name}` }))}
            disabled={disabled}
          />
        </Field>
      </div>

      <div className="flex flex-col gap-1.5">
        {/* A <label htmlFor> cannot target a radiogroup div; use aria-labelledby instead. */}
        <span id={`${idPrefix}-type-label`} className="text-label font-medium text-ink">
          {t('admin.catalog.typeLabel')}
        </span>
        <Segmented
          value={productType}
          onChange={(v) => setProductType(v as ProductType)}
          ariaLabel={t('admin.catalog.typeLabel')}
          ariaLabelledBy={`${idPrefix}-type-label`}
          ariaDescribedBy={`${idPrefix}-type-hint`}
          disabled={disabled}
          options={[
            { value: 'RETAIL', label: t('admin.catalog.typeRETAIL') },
            ...(businessTypeAllowsFnb(businessType) || prod?.productType === 'MENU_FNB'
              ? [{ value: 'MENU_FNB', label: t('admin.catalog.typeMENU_FNB') }]
              : []),
          ]}
        />
        <p id={`${idPrefix}-type-hint`} className="text-caption text-ink-muted">
          {t('admin.catalog.typeHint')}
        </p>
      </div>

      {!prod && !hasVariants ? (
        <Field label={t('admin.catalog.barcodeLabel')} htmlFor={`${idPrefix}-barcode`}>
          <Input
            id={`${idPrefix}-barcode`}
            value={barcode}
            onChange={(e) => setBarcode(e.target.value)}
            disabled={disabled}
          />
        </Field>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Switch
          label={t('admin.catalog.trackStockLabel')}
          checked={trackStock}
          disabled={disabled}
          onCheckedChange={setTrackStock}
        />
        <Switch
          label={t('admin.catalog.taxableLabel')}
          checked={taxable}
          disabled={disabled}
          onCheckedChange={setTaxable}
        />
        <Switch
          label={t('admin.catalog.isOpenPriceLabel')}
          checked={isOpenPrice}
          disabled={disabled}
          onCheckedChange={setIsOpenPrice}
        />
        {productType === 'RETAIL' ? (
          <div className="flex flex-col gap-1">
            <Switch
              label={t('admin.catalog.isSellableLabel')}
              checked={isSellable}
              disabled={disabled}
              onCheckedChange={setIsSellable}
            />
            <p className="text-caption text-ink-muted">{t('admin.catalog.isSellableHint')}</p>
          </div>
        ) : null}
        <Switch
          label={t('admin.catalog.isActiveLabel')}
          checked={isActive}
          disabled={disabled}
          onCheckedChange={setIsActive}
        />
      </div>
    </>
  )
}
