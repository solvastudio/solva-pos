import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Tabs, type TabItem } from '~/components/ui'
import type { AdminProductDetail, UomView } from '~/modules/catalog/shared'
import { businessTypeAllowsFnb, type BusinessType } from '~/modules/identity/shared'
import { AuditHistoryList } from '../audit/AuditHistoryList'
import { ModifierGroupsEditor } from '../fnb/ModifierGroupsEditor'
import { RecipeEditor } from '../fnb/RecipeEditor'
import { ProductAvailabilityTab } from './ProductAvailabilityTab'
import { ProductPricesTab } from './ProductPricesTab'
import { buildProductTabRules, visibleProductTabs } from './product-tabs'
import { UomBarcodeTab } from './UomBarcodeTab'
import { VariantsTab } from './VariantsTab'

export interface ProductDetailTabsProps {
  tenantSlug: string
  detail: AdminProductDetail
  uoms: readonly UomView[]
  canEditMaster: boolean
  canManageTenantWide: boolean
  scopedOutletIds: readonly string[] | null
  historyEnabled: boolean
  canViewAuditSensitive: boolean
  businessType: BusinessType
  /** Content of the Info tab (the product form). */
  infoContent: ReactNode
  activeTab: string
  onTabChange: (tab: string) => void
  /** Reports unsaved input in a tab other than Info. */
  onDirtyChange: (dirty: boolean) => void
}

/** Tab strip of an existing product. */
export function ProductDetailTabs({
  tenantSlug,
  detail,
  uoms,
  canEditMaster,
  canManageTenantWide,
  scopedOutletIds,
  historyEnabled,
  canViewAuditSensitive,
  businessType,
  infoContent,
  activeTab,
  onTabChange: setActiveTab,
  onDirtyChange: setTabDirty,
}: ProductDetailTabsProps) {
  const { t } = useTranslation()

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
    <Tabs
      items={tabs}
      value={activeTab}
      onValueChange={setActiveTab}
      size="md"
      ariaLabel={t('admin.catalog.tabsLabel')}
    />
  )
}
