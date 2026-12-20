import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useTranslate } from '~/hooks/use-translate'
import { BackLink } from '~/components/admin/BackLink'
import { DirtyBlocker } from '~/components/admin/DirtyBlocker'
import { Button } from '~/components/ui'
import { buttonVariants } from '~/components/ui/Button'
import {
  generateSkus,
  VariantLimitError,
  type AdminProductDetail,
  type CategoryView,
  type UomView,
} from '~/modules/catalog/shared'
import type { BusinessType } from '~/modules/identity/shared'
import { ProductDetailTabs } from './ProductDetailTabs'
import { ProductInfoFields } from './ProductInfoFields'
import { ProductPosPreviewCard } from './ProductPosPreviewCard'
import { ProductSaveDialogs } from './ProductSaveDialogs'
import { ProductVariantFields } from './ProductVariantFields'
import { useDualTaxState } from './use-dual-tax-state'
import { useProductCodeSuggestion, useProductNameMatches } from './use-product-code-suggestion'
import {
  findIncompleteDraft,
  isProductFormDirty,
  parseDraftAttributes,
  useProductFormFields,
  type VariantProblem,
} from './use-product-form-fields'
import { useProductSaveFlow } from './use-product-save-flow'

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
  /** The page's validated `?back=` value; Cancel returns there instead of the product list. */
  back?: string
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
  back,
  activeTab: controlledTab,
  onTabChange,
}: ProductFormProps) {
  const { t } = useTranslation()
  const translate = useTranslate()
  const idPrefix = useId()
  const isEditing = Boolean(detail)
  const prod = detail?.product ?? null
  const { hasDualTaxOutlet } = useDualTaxState(tenantSlug)

  const [localTab, setLocalTab] = useState('info')
  const activeTab = controlledTab ?? localTab
  const setActiveTab = onTabChange ?? setLocalTab
  const fields = useProductFormFields(prod)
  const { name, code, setCode, productType, isOpenPrice, hasVariants, draftAttrs } = fields
  // New product only: true once the user typed a code, which stops the generated suggestion (BR-CAT-049).
  const [codeTouched, setCodeTouched] = useState(false)
  // Dirty draft of the active tab other than Info (its content unmounts when the tab changes).
  const [tabDirty, setTabDirty] = useState(false)

  const infoDirty = isProductFormDirty(prod, fields, codeTouched)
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

  const variantPreview = useMemo(() => {
    if (isEditing || !hasVariants) return { specs: [], problem: null as VariantProblem | null }
    // Complete rows only, each remembering its row on screen.
    const complete = draftAttrs.flatMap((draft, row) =>
      parseDraftAttributes([draft]).map((a) => ({
        row,
        name: a.name,
        values: a.values.map((v, i) => ({ id: `${row}-${i}`, value: v })),
      })),
    )

    if (complete.length === 0) return { specs: [], problem: null }
    try {
      const res = generateSkus({
        productCode: code.trim() || 'SKU',
        attributes: complete,
        existing: [],
      })
      return { specs: res.create, problem: null }
    } catch (err) {
      if (!(err instanceof VariantLimitError)) throw err
      const problem: VariantProblem = {
        message: translate(err.message, err.params),
        input: err.code === 'DUPLICATE_ATTRIBUTE_NAME' ? 'name' : 'values',
        row: err.attributeIndex === undefined ? null : complete[err.attributeIndex]!.row,
      }
      return { specs: [], problem }
    }
  }, [isEditing, hasVariants, draftAttrs, code, translate])
  const incomplete = !isEditing && hasVariants ? findIncompleteDraft(draftAttrs) : null
  const variantProblem =
    variantPreview.problem ??
    (incomplete ? { ...incomplete, message: t('admin.catalog.variantIncompleteError') } : null)

  const flow = useProductSaveFlow({
    tenantSlug,
    prod,
    fields,
    codeIsAuto,
    refreshCodeSuggestion: () => codeSuggestion.refresh(),
    idPrefix,
    variantProblem,
  })
  const disabled = !canEditMaster || flow.saving
  // A limit or duplicate shows while typing; an unfinished draft only after Save.
  const shownVariantProblem =
    variantPreview.problem || flow.fieldErrors.variants ? variantProblem : null

  const infoContent = (
    <form
      onSubmit={flow.handleSubmit}
      noValidate
      className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3"
    >
      <div className="flex flex-col gap-4 lg:col-span-2">
        <ProductInfoFields
          idPrefix={idPrefix}
          fields={fields}
          prod={prod}
          categories={categories}
          uoms={uoms}
          businessType={businessType}
          hasDualTaxOutlet={hasDualTaxOutlet}
          disabled={disabled}
          fieldErrors={flow.fieldErrors}
          nameMatches={nameMatches}
          codeIsAuto={codeIsAuto}
          onCodeChange={(value) => {
            setCode(value)
            // Typing takes over from the suggestion; clearing the field hands control back to it.
            if (!isEditing) setCodeTouched(value.length > 0)
          }}
        />

        {!isEditing ? (
          <ProductVariantFields
            hasVariants={hasVariants}
            setHasVariants={fields.setHasVariants}
            draftAttrs={draftAttrs}
            setDraftAttrs={fields.setDraftAttrs}
            specs={variantPreview.specs}
            problem={shownVariantProblem}
            idPrefix={idPrefix}
            disabled={disabled}
          />
        ) : null}

        {flow.formError ? (
          <p role="alert" className="text-body text-danger-ink">
            {flow.formError}
          </p>
        ) : null}

        {canEditMaster ? (
          <div className="flex flex-wrap items-center gap-3">
            {/* Unsaved changes are confirmed by DirtyBlocker. */}
            <BackLink
              back={back}
              fallback="/admin/catalog"
              className={buttonVariants({ variant: 'secondary' })}
            >
              {t('common.cancel')}
            </BackLink>
            <Button type="submit" loading={flow.saving}>
              {t('admin.catalog.saveProduct')}
            </Button>
            {prod && prod.isActive ? (
              <Button
                type="button"
                variant="danger"
                onClick={flow.askDeactivate}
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

      <ProductSaveDialogs flow={flow} detail={detail ?? null} code={code} productType={productType} />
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
