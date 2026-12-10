import { useId, useMemo, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { DirtyBlocker } from '~/components/admin/DirtyBlocker'
import { Button, Chip, Field, Input, Segmented, Select, Switch } from '~/components/ui'
import { previewProductCodeChangeFn } from '~/functions/catalog/catalog-read.fn'
import {
  generateSkus,
  VariantLimitError,
  type AdminProductDetail,
  type CategoryView,
  type ProductCodeChangePreview,
  type ProductType,
  type UomView,
} from '~/modules/catalog/shared'
import { businessTypeAllowsFnb, type BusinessType } from '~/modules/identity/shared'
import { ProductDetailTabs } from './ProductDetailTabs'
import {
  DeactivateProductDialog,
  ProductTypeChangeDialog,
  SkuPrefixChangeDialog,
} from './ProductFormDialogs'
import { ProductNameWarning } from './ProductNameWarning'
import { ProductPosPreviewCard } from './ProductPosPreviewCard'
import { ProductVariantFields } from './ProductVariantFields'
import { useProductCodeSuggestion, useProductNameMatches } from './use-product-code-suggestion'
import {
  isProductFormDirty,
  parseDraftAttributes,
  useProductFormFields,
} from './use-product-form-fields'
import { useProductFormMutations } from './use-product-form-mutations'

export interface ProductFormProps {
  tenantSlug: string
  detail?: AdminProductDetail | null
  categories: readonly CategoryView[]
  uoms: readonly UomView[]
  /** Holds `catalog.manage`: may edit tenant-wide master data (product info, variants, UOMs, modifiers, recipe). */
  canEditMaster: boolean
  /** Tenant-wide outlet access: may edit the default price. */
  canManageTenantWide: boolean
  scopedOutletIds: readonly string[] | null
  historyEnabled?: boolean
  canViewAuditSensitive?: boolean
  businessType?: BusinessType
  /** Controlled active tab (the detail page keeps it in the URL). Omit to let the form keep it in state. */
  activeTab?: string
  /** Called with the tab id when the member picks another tab. */
  onTabChange?: (tab: string) => void
}

// DraftAttribute is exported by ./use-product-form-fields.

export function ProductForm({
  tenantSlug,
  detail,
  categories,
  uoms,
  canEditMaster,
  canManageTenantWide,
  scopedOutletIds,
  historyEnabled = false,
  canViewAuditSensitive = false,
  businessType = 'BOTH',
  activeTab: controlledTab,
  onTabChange,
}: ProductFormProps) {
  const { t } = useTranslation()
  const idPrefix = useId()
  const isEditing = Boolean(detail)
  const prod = detail?.product ?? null

  const [localTab, setLocalTab] = useState('info')
  const activeTab = controlledTab ?? localTab
  const setActiveTab = onTabChange ?? setLocalTab
  const fields = useProductFormFields(prod)
  const {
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
  } = fields
  // New product only: true once the user typed a code, which stops the generated suggestion (BR-CAT-049).
  const [codeTouched, setCodeTouched] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [confirmDeactivate, setConfirmDeactivate] = useState(false)
  // Save request parked until the user confirms deactivation or type change from the Info form.
  const [pendingSave, setPendingSave] = useState<{ renameSkuPrefix?: boolean } | null>(null)
  const [pendingTypeSave, setPendingTypeSave] = useState<{ renameSkuPrefix?: boolean } | null>(null)
  const [codePreview, setCodePreview] = useState<ProductCodeChangePreview | null>(null)
  // Dirty draft of the active tab other than Info (its content unmounts when the tab changes).
  const [tabDirty, setTabDirty] = useState(false)

  const infoDirty = isProductFormDirty(
    prod,
    {
      name,
      code,
      categoryId,
      productType,
      baseUomId,
      barcode,
      trackStock,
      taxable,
      isOpenPrice,
      isSellable,
      isActive,
      hasVariants,
      draftAttrs,
    },
    codeTouched,
  )
  const dirtyBlocker = <DirtyBlocker dirty={infoDirty || tabDirty} dirtyWithinPage={tabDirty} />

  const codeSuggestion = useProductCodeSuggestion({
    tenantSlug,
    enabled: !isEditing && canEditMaster,
    name,
    codeTouched,
    setCode,
  })
  const nameMatches = useProductNameMatches({
    tenantSlug,
    name,
    productId: prod?.id ?? null,
    storedName: prod?.name ?? null,
  })
  const codeIsAuto = !isEditing && !codeTouched

  const catMap = new Map(categories.map((c) => [c.id, c]))
  const categoryOptions = categories.map((c) => {
    const parent = c.parentId ? catMap.get(c.parentId) : null
    return {
      value: c.id,
      label: parent ? `${parent.name} > ${c.name}` : c.name,
    }
  })

  const variantPreview = useMemo(() => {
    if (isEditing || !hasVariants) return { specs: [], error: null as string | null }
    const validAttrs = parseDraftAttributes(draftAttrs).map((a) => ({
      name: a.name,
      values: a.values.map((v, i) => ({ id: `${a.id}-${i}`, value: v })),
    }))

    if (validAttrs.length === 0) return { specs: [], error: null }
    try {
      const res = generateSkus({
        productCode: code.trim() || 'SKU',
        attributes: validAttrs,
        existing: [],
      })
      return { specs: res.create, error: null }
    } catch (err) {
      if (err instanceof VariantLimitError) {
        return { specs: [], error: err.message }
      }
      return { specs: [], error: t('admin.catalog.maxSkusError') }
    }
  }, [isEditing, hasVariants, draftAttrs, code, t])

  const { saveMut, deactivateMut } = useProductFormMutations({
    tenantSlug,
    prod,
    fields,
    codeIsAuto,
    refreshCodeSuggestion: () => codeSuggestion.refresh(),
    setFormError,
    setConfirmDeactivate,
  })

  function clearFieldError(field: string) {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev
      const copy = { ...prev }
      delete copy[field]
      return copy
    })
  }

  /** Single entry point for saving the Info form; inserts confirmation dialogs when needed. */
  function requestSave(
    vars: { renameSkuPrefix?: boolean },
    opts: { typeConfirmed?: boolean } = {},
  ) {
    if (prod && productType !== prod.productType && !opts.typeConfirmed) {
      setPendingTypeSave(vars)
      return
    }
    if (prod && prod.isActive && !isActive) {
      setPendingSave(vars)
      return
    }
    saveMut.mutate(vars)
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setFormError(null)
    const nextErrors: Record<string, string> = {}
    if (!name.trim()) {
      nextErrors.name = t('validation.fieldRequired', { field: t('admin.catalog.nameLabel') })
    }
    if (!code.trim()) {
      nextErrors.code = t('validation.fieldRequired', { field: t('admin.catalog.codeLabel') })
    }
    if (!categoryId) {
      nextErrors.categoryId = t('validation.selectRequired', {
        field: t('admin.catalog.categoryLabel'),
      })
    }
    if (!baseUomId) {
      nextErrors.baseUomId = t('validation.selectRequired', {
        field: t('admin.catalog.baseUomLabel'),
      })
    }
    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors)
      return
    }
    setFieldErrors({})
    if (prod && prod.hasVariants && code.trim() !== prod.code) {
      try {
        const preview = await previewProductCodeChangeFn({
          data: { productId: prod.id, newCode: code.trim() },
        })
        if (preview.plan.rename.length > 0 || preview.plan.skipped.length > 0) {
          setCodePreview(preview)
          return
        }
      } catch (err) {
        setFormError(err instanceof Error ? err.message : String(err))
        return
      }
    }
    requestSave({})
  }

  const infoContent = (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3"
    >
      <div className="flex flex-col gap-4 lg:col-span-2">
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
                onChange={(e) => {
                  setName(e.target.value)
                  clearFieldError('name')
                }}
                disabled={!canEditMaster || saveMut.isPending}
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
              onChange={(e) => {
                setCode(e.target.value)
                // Typing takes over from the suggestion; clearing the field hands control back to it.
                if (!isEditing) setCodeTouched(e.target.value.length > 0)
                clearFieldError('code')
              }}
              disabled={!canEditMaster || saveMut.isPending}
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
              onValueChange={(v) => {
                setCategoryId(v)
                clearFieldError('categoryId')
              }}
              invalid={Boolean(fieldErrors.categoryId)}
              placeholder={t('admin.catalog.selectCategory')}
              options={categoryOptions}
              disabled={!canEditMaster || saveMut.isPending}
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
              onValueChange={(v) => {
                setBaseUomId(v)
                clearFieldError('baseUomId')
              }}
              invalid={Boolean(fieldErrors.baseUomId)}
              placeholder={t('admin.catalog.selectUom')}
              options={uoms.map((u) => ({ value: u.id, label: `${u.code} — ${u.name}` }))}
              disabled={!canEditMaster || saveMut.isPending}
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
            disabled={!canEditMaster || saveMut.isPending}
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

        {!isEditing && !hasVariants ? (
          <Field label={t('admin.catalog.barcodeLabel')} htmlFor={`${idPrefix}-barcode`}>
            <Input
              id={`${idPrefix}-barcode`}
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
              disabled={!canEditMaster || saveMut.isPending}
            />
          </Field>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Switch
            label={t('admin.catalog.trackStockLabel')}
            checked={trackStock}
            disabled={!canEditMaster || saveMut.isPending}
            onCheckedChange={setTrackStock}
          />
          <Switch
            label={t('admin.catalog.taxableLabel')}
            checked={taxable}
            disabled={!canEditMaster || saveMut.isPending}
            onCheckedChange={setTaxable}
          />
          <Switch
            label={t('admin.catalog.isOpenPriceLabel')}
            checked={isOpenPrice}
            disabled={!canEditMaster || saveMut.isPending}
            onCheckedChange={setIsOpenPrice}
          />
          {productType === 'RETAIL' ? (
            <div className="flex flex-col gap-1">
              <Switch
                label={t('admin.catalog.isSellableLabel')}
                checked={isSellable}
                disabled={!canEditMaster || saveMut.isPending}
                onCheckedChange={setIsSellable}
              />
              <p className="text-caption text-ink-muted">{t('admin.catalog.isSellableHint')}</p>
            </div>
          ) : null}
          <Switch
            label={t('admin.catalog.isActiveLabel')}
            checked={isActive}
            disabled={!canEditMaster || saveMut.isPending}
            onCheckedChange={setIsActive}
          />
        </div>

        {!isEditing ? (
          <ProductVariantFields
            hasVariants={hasVariants}
            setHasVariants={setHasVariants}
            draftAttrs={draftAttrs}
            setDraftAttrs={setDraftAttrs}
            variantPreview={variantPreview}
            disabled={!canEditMaster || saveMut.isPending}
          />
        ) : null}

        {formError ? (
          <p role="alert" className="text-body text-danger-ink">
            {formError}
          </p>
        ) : null}

        {canEditMaster ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" loading={saveMut.isPending} disabled={Boolean(variantPreview.error)}>
              {t('admin.catalog.saveProduct')}
            </Button>
            {prod && prod.isActive ? (
              <Button
                type="button"
                variant="danger"
                onClick={() => setConfirmDeactivate(true)}
              >
                {t('admin.catalog.deactivateButton')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      <div>
        <ProductPosPreviewCard
          name={name}
          code={code}
          productType={productType}
          isOpenPrice={isOpenPrice}
        />
      </div>

      <DeactivateProductDialog
        open={confirmDeactivate || pendingSave !== null}
        productName={prod?.name ?? ''}
        loading={deactivateMut.isPending || saveMut.isPending}
        onCancel={() => {
          setConfirmDeactivate(false)
          setPendingSave(null)
        }}
        onConfirm={() => {
          if (pendingSave) {
            const vars = pendingSave
            setPendingSave(null)
            saveMut.mutate(vars)
            return
          }
          deactivateMut.mutate()
        }}
      />

      <SkuPrefixChangeDialog
        preview={codePreview}
        fromCode={prod?.code ?? ''}
        toCode={code.trim()}
        saving={saveMut.isPending}
        onCancel={() => setCodePreview(null)}
        onChoose={(renameSkuPrefix) => {
          setCodePreview(null)
          requestSave({ renameSkuPrefix })
        }}
      />

      <ProductTypeChangeDialog
        open={pendingTypeSave !== null}
        fromType={prod?.productType ?? null}
        toType={productType}
        recipeItemCount={detail?.recipeItemCount ?? 0}
        modifierGroupLinkCount={detail?.modifierGroupLinkCount ?? 0}
        saving={saveMut.isPending}
        onCancel={() => setPendingTypeSave(null)}
        onConfirm={() => {
          const vars = pendingTypeSave ?? {}
          setPendingTypeSave(null)
          requestSave(vars, { typeConfirmed: true })
        }}
      />
    </form>
  )

  if (!detail) {
    return (
      <>
        {dirtyBlocker}
        {infoContent}
      </>
    )
  }

  return (
    <>
      {dirtyBlocker}
      <ProductDetailTabs
        tenantSlug={tenantSlug}
        detail={detail}
        uoms={uoms}
        canEditMaster={canEditMaster}
        canManageTenantWide={canManageTenantWide}
        scopedOutletIds={scopedOutletIds}
        historyEnabled={historyEnabled}
        canViewAuditSensitive={canViewAuditSensitive}
        businessType={businessType}
        infoContent={infoContent}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onDirtyChange={setTabDirty}
      />
    </>
  )
}
