import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useMemo, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { DirtyBlocker } from '~/components/admin/DirtyBlocker'
import {
  Button,
  Card,
  Chip,
  Field,
  Input,
  Plus,
  Segmented,
  Select,
  Switch,
  Tabs,
  Trash2,
  useToast,
  type TabItem,
} from '~/components/ui'
import { previewProductCodeChangeFn } from '~/functions/catalog/catalog-read.fn'
import {
  createProductFn,
  deactivateProductFn,
  updateProductFn,
} from '~/functions/catalog/catalog-write.fn'
import { useTenantNavigate } from '~/hooks/use-tenant-navigate'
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
import { qk } from '~/queries/keys'
import { AuditHistoryList } from '../audit/AuditHistoryList'
import { ModifierGroupsEditor } from '../fnb/ModifierGroupsEditor'
import { RecipeEditor } from '../fnb/RecipeEditor'
import { ProductAvailabilityTab } from './ProductAvailabilityTab'
import {
  DeactivateProductDialog,
  ProductTypeChangeDialog,
  SkuPrefixChangeDialog,
} from './ProductFormDialogs'
import { ProductPricesTab } from './ProductPricesTab'
import { buildProductTabRules, visibleProductTabs } from './product-tabs'
import { UomBarcodeTab } from './UomBarcodeTab'
import { VariantsTab } from './VariantsTab'
import { ProductNameWarning } from './ProductNameWarning'
import { useProductCodeSuggestion, useProductNameMatches } from './use-product-code-suggestion'
import {
  isProductFormDirty,
  parseDraftAttributes,
  useProductFormFields,
} from './use-product-form-fields'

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
  const translate = t as (k: string, p?: Record<string, string | number>) => string
  const idPrefix = useId()
  const toast = useToast()
  const navigate = useTenantNavigate()
  const queryClient = useQueryClient()
  const isEditing = Boolean(detail)
  const prod = detail?.product ?? null

  const [localTab, setLocalTab] = useState('info')
  const activeTab = controlledTab ?? localTab
  const setActiveTab = onTabChange ?? setLocalTab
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
  } = useProductFormFields(prod)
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

  const saveMut = useMutation({
    retry: 0,
    mutationFn: async (vars: { renameSkuPrefix?: boolean } = {}) => {
      if (prod) {
        return updateProductFn({
          data: {
            id: prod.id,
            categoryId,
            code: code.trim(),
            name: name.trim(),
            productType,
            baseUomId,
            trackStock,
            taxable,
            isActive,
            isOpenPrice,
            isSellable: productType === 'RETAIL' ? isSellable : true,
            ...(vars.renameSkuPrefix !== undefined ? { renameSkuPrefix: vars.renameSkuPrefix } : {}),
          },
        })
      }
      const attrsPayload = hasVariants
        ? parseDraftAttributes(draftAttrs).map((a) => ({ name: a.name, values: a.values }))
        : undefined
      return createProductFn({
        data: {
          categoryId,
          code: code.trim(),
          codeSource: codeIsAuto ? 'auto' : 'manual',
          name: name.trim(),
          productType,
          hasVariants,
          baseUomId,
          trackStock,
          taxable,
          isOpenPrice,
          isSellable: productType === 'RETAIL' ? isSellable : true,
          isActive,
          barcode: !hasVariants && barcode.trim() ? barcode.trim() : null,
          attributes: attrsPayload,
        },
      })
    },
    onSuccess: (res) => {
      if (!res.ok) {
        setFormError(translate(res.errorKey, res.errorParams))
        // A generated code may have been taken meanwhile; fetch the next free one.
        if (codeIsAuto) codeSuggestion.refresh()
        return
      }
      setFormError(null)
      queryClient.invalidateQueries({ queryKey: qk.products(tenantSlug) })
      toast.show({ tone: 'success', message: t('admin.catalog.saved') })
      if (!prod && res.data && 'product' in res.data) {
        void navigate({
          to: '/$tenant/admin/catalog/$productId',
          params: { productId: res.data.product.id },
          replace: true,
          ignoreBlocker: true,
        })
      } else if (prod) {
        queryClient.invalidateQueries({ queryKey: qk.productDetail(tenantSlug, prod.id) })
      }
    },
    onError: (err) => setFormError(err.message),
  })

  const deactivateMut = useMutation({
    retry: 0,
    mutationFn: async () => {
      if (!prod) throw new Error('Missing product')
      return deactivateProductFn({ data: { id: prod.id } })
    },
    onSuccess: (res) => {
      if (!res.ok) {
        setFormError(translate(res.errorKey, res.errorParams))
        setConfirmDeactivate(false)
        return
      }
      setConfirmDeactivate(false)
      setIsActive(false)
      queryClient.invalidateQueries({ queryKey: qk.products(tenantSlug) })
      if (prod) {
        queryClient.invalidateQueries({ queryKey: qk.productDetail(tenantSlug, prod.id) })
      }
      toast.show({ tone: 'info', message: t('admin.catalog.deactivated') })
    },
    onError: (err) => {
      setFormError(err.message)
      setConfirmDeactivate(false)
    },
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
          <div className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4">
            <Switch
              label={t('admin.catalog.hasVariantsLabel')}
              checked={hasVariants}
              disabled={!canEditMaster || saveMut.isPending}
              onCheckedChange={setHasVariants}
            />
            {hasVariants ? (
              <div className="flex flex-col gap-3">
                <p className="text-caption text-ink-soft">{t('admin.catalog.variantModeHint')}</p>
                {draftAttrs.map((attr, idx) => (
                  <div key={attr.id} className="grid grid-cols-1 gap-2 sm:grid-cols-5">
                    <div className="sm:col-span-2">
                      <Input
                        value={attr.name}
                        aria-label={t('admin.catalog.attributeNameLabel')}
                        placeholder={t('admin.catalog.attributeNameLabel')}
                        onChange={(e) =>
                          setDraftAttrs((prev) =>
                            prev.map((p, i) => (i === idx ? { ...p, name: e.target.value } : p)),
                          )
                        }
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <Input
                        value={attr.valuesRaw}
                        aria-label={t('admin.catalog.attributeValuesLabel')}
                        placeholder={t('admin.catalog.attributeValuesLabel')}
                        onChange={(e) =>
                          setDraftAttrs((prev) =>
                            prev.map((p, i) =>
                              i === idx ? { ...p, valuesRaw: e.target.value } : p,
                            ),
                          )
                        }
                      />
                    </div>
                    <div className="flex items-center">
                      {draftAttrs.length > 1 ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setDraftAttrs((prev) => prev.filter((_, i) => i !== idx))
                          }
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ))}
                {draftAttrs.length < 3 ? (
                  <div>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        setDraftAttrs((prev) => [
                          ...prev,
                          { id: `attr-${prev.length + 1}`, name: '', valuesRaw: '' },
                        ])
                      }
                    >
                      <Plus className="size-4" />
                      {t('admin.catalog.addAttribute')}
                    </Button>
                  </div>
                ) : null}

                {variantPreview.error ? (
                  <p role="alert" className="text-body text-danger-ink">
                    {variantPreview.error}
                  </p>
                ) : variantPreview.specs.length > 0 ? (
                  <div className="rounded-sm bg-surface-sunken p-3">
                    <p className="mb-2 text-caption font-semibold text-ink">
                      {t('admin.catalog.previewCombinations', {
                        count: variantPreview.specs.length,
                      })}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {variantPreview.specs.slice(0, 12).map((s) => (
                        <Chip key={s.skuCode} status="tag" label={`${s.skuCode}: ${s.variantLabel}`} />
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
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
        <Card className="flex flex-col gap-2 p-4">
          <h3 className="text-caption font-semibold uppercase text-ink-soft">
            {t('admin.catalog.posPreviewTitle')}
          </h3>
          <div className="rounded-md border border-line bg-surface-sunken p-4">
            <p className="text-body font-semibold text-ink">
              {name.trim() || t('admin.catalog.nameLabel')}
            </p>
            <p className="font-mono text-caption text-ink-soft">{code.trim() || 'SKU'}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Chip
                status={productType === 'MENU_FNB' ? 'type_fnb' : 'type_retail'}
                label={t(`admin.catalog.type${productType}`)}
              />
              {isOpenPrice ? (
                <Chip status="open_price" label={t('admin.catalog.openPriceBadge')} />
              ) : null}
            </div>
          </div>
        </Card>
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

  const isMenu = detail.product.productType === 'MENU_FNB'
  const fnbAllowed = businessTypeAllowsFnb(businessType)
  const editorMode: 'edit' | 'readOnly' | 'dormant' = isMenu
    ? fnbAllowed
      ? 'edit'
      : 'readOnly'
    : 'dormant'
  const visible = visibleProductTabs(
    buildProductTabRules({ canEditMaster, historyEnabled, detail }),
  )

  const tabs: readonly TabItem[] = [
    { value: 'info', label: t('admin.catalog.tabInfo'), content: infoContent },
    {
      value: 'variants',
      label: t('admin.catalog.tabVariants'),
      content: (
        <div className="mt-6">
          <VariantsTab
            tenantSlug={tenantSlug}
            detail={detail}
            canEditMaster={canEditMaster}
            onDirtyChange={setTabDirty}
          />
        </div>
      ),
    },
    {
      value: 'uoms',
      label: t('admin.catalog.tabUoms'),
      content: (
        <div className="mt-6">
          <UomBarcodeTab
            tenantSlug={tenantSlug}
            detail={detail}
            uoms={uoms}
            canEditMaster={canEditMaster}
            canManageTenantWide={canManageTenantWide}
            onDirtyChange={setTabDirty}
          />
        </div>
      ),
    },
    ...(visible.has('prices')
      ? [
          {
            value: 'prices',
            label: t('admin.catalog.tabPrices'),
            content: (
              <div className="mt-6">
                <ProductPricesTab
                  tenantSlug={tenantSlug}
                  detail={detail}
                  uoms={uoms}
                  canEditDefault={canManageTenantWide}
                  scopedOutletIds={scopedOutletIds}
                  onDirtyChange={setTabDirty}
                />
              </div>
            ),
          },
        ]
      : []),
    ...(visible.has('availability')
      ? [
          {
            value: 'availability',
            label: t('admin.catalog.tabAvailability'),
            content: (
              <div className="mt-6">
                <ProductAvailabilityTab
                  tenantSlug={tenantSlug}
                  detail={detail}
                  scopedOutletIds={scopedOutletIds}
                />
              </div>
            ),
          },
        ]
      : []),
    ...(visible.has('modifiers')
      ? [
          {
            value: 'modifiers',
            label: t('admin.catalog.tabModifiers'),
            content: (
              <div className="mt-6">
                <ModifierGroupsEditor
                  tenantSlug={tenantSlug}
                  productId={detail.product.id}
                  canEdit={canEditMaster}
                  mode={editorMode}
                />
              </div>
            ),
          },
        ]
      : []),
    ...(visible.has('recipe')
      ? [
          {
            value: 'recipe',
            label: t('admin.catalog.tabRecipe'),
            content: (
              <div className="mt-6">
                <RecipeEditor
                  tenantSlug={tenantSlug}
                  detail={detail}
                  canEdit={canEditMaster}
                  mode={editorMode}
                  onDirtyChange={setTabDirty}
                />
              </div>
            ),
          },
        ]
      : []),
    ...(visible.has('history')
      ? [
          {
            value: 'history',
            label: t('admin.audit.history.tabLabel'),
            content: (
              <div className="mt-6">
                <AuditHistoryList
                  entityType="product"
                  entityId={detail.product.id}
                  canViewSensitive={Boolean(canViewAuditSensitive)}
                />
              </div>
            ),
          },
        ]
      : []),
  ]

  return (
    <>
      {dirtyBlocker}
      <Tabs
        items={tabs}
        value={activeTab}
        onValueChange={setActiveTab}
        size="md"
        ariaLabel={t('admin.catalog.tabsLabel')}
      />
    </>
  )
}
