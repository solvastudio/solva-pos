import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, EmptyState, Inbox, Tabs, type TabItem } from '~/components/ui'
import type { BusinessType } from '~/modules/identity/shared'
import { StockDocsNavContext } from './stock-docs-context'
import { GrAdjustmentsTab } from './GrAdjustmentsTab'
import { PurchaseReturnsTab } from './PurchaseReturnsTab'
import { ReceiptsTab } from './ReceiptsTab'
import { StockAdjustmentsTab } from './StockAdjustmentsTab'
import { StocktakesTab } from './StocktakesTab'
import { SuppliersTab } from './SuppliersTab'
import { TransfersTab } from './TransfersTab'

/**
 * SCR-A06 — stock documents: goods receipt (GR), GR adjustments (GRA), inter-outlet transfers, stocktake, and suppliers.
 * Every action calls a server service; validation and figures live entirely on the server.
 */

export interface StockDocumentsPanelProps {
  canManage: boolean
  canManageSuppliers: boolean
  canCostAdjust: boolean
  canStockAdjust: boolean
  canViewCost: boolean
  businessType?: BusinessType
}

export function StockDocumentsPanel({
  canManage,
  canManageSuppliers,
  canCostAdjust,
  canStockAdjust,
  canViewCost,
  businessType = 'BOTH',
}: StockDocumentsPanelProps) {
  const { t } = useTranslation()
  const [blockDocNo, setBlockDocNo] = useState<string | null>(null)
  const [graPrefillGrId, setGraPrefillGrId] = useState<string | null>(null)
  const [grrPrefillGrId, setGrrPrefillGrId] = useState<string | null>(null)

  const items: readonly TabItem[] = [
    ...(canManage
      ? [
          {
            value: 'receipts',
            label: t('admin.stock.tabReceipts'),
            content: <ReceiptsTab canViewCost={canViewCost} canCostAdjust={canCostAdjust} />,
          },
        ]
      : []),
    ...(canCostAdjust
      ? [
          {
            value: 'grAdjustments',
            label: t('admin.stock.tabGrAdjustments'),
            content: (
              <GrAdjustmentsTab
                canViewCost={canViewCost}
                prefillGoodsReceiptId={graPrefillGrId}
                onPrefillConsumed={() => setGraPrefillGrId(null)}
              />
            ),
          },
          {
            value: 'purchaseReturns',
            label: t('admin.stock.tabPurchaseReturns'),
            content: (
              <PurchaseReturnsTab
                canViewCost={canViewCost}
                prefillGoodsReceiptId={grrPrefillGrId}
                onPrefillConsumed={() => setGrrPrefillGrId(null)}
              />
            ),
          },
        ]
      : []),
    ...(canStockAdjust
      ? [
          {
            value: 'stockAdjustments',
            label: t('admin.stock.tabStockAdjustments'),
            content: <StockAdjustmentsTab canViewCost={canViewCost} businessType={businessType} />,
          },
        ]
      : []),
    ...(canManage
      ? [
          { value: 'transfers', label: t('admin.stock.tabTransfers'), content: <TransfersTab /> },
          { value: 'stocktakes', label: t('admin.stock.tabStocktakes'), content: <StocktakesTab /> },
          {
            value: 'suppliers',
            label: t('admin.stock.tabSuppliers'),
            content: <SuppliersTab canManage={canManageSuppliers} />,
          },
        ]
      : []),
  ]

  const [tab, setTab] = useState(() => items[0]?.value ?? 'receipts')

  return (
    <StockDocsNavContext.Provider
      value={{
        showStocktakeBlock: setBlockDocNo,
        openGrAdjustment: (goodsReceiptId) => {
          setGraPrefillGrId(goodsReceiptId)
          setTab('grAdjustments')
        },
        openPurchaseReturn: (goodsReceiptId) => {
          setGrrPrefillGrId(goodsReceiptId)
          setTab('purchaseReturns')
        },
      }}
    >
      <div className="flex flex-col gap-4">
        {blockDocNo ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-danger-solid bg-danger-soft p-3 text-body-sm text-danger-ink"
          >
            <span>{t('admin.stock.err.blockedByStocktake', { docNo: blockDocNo })}</span>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setTab('stocktakes')
                  setBlockDocNo(null)
                }}
              >
                {t('admin.stock.openStocktake')}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setBlockDocNo(null)}>
                {t('common.close')}
              </Button>
            </div>
          </div>
        ) : null}
        {items.length > 0 ? (
          <Tabs items={items} value={tab} onValueChange={setTab} size="md" ariaLabel={t('admin.stock.documentsLabel')} />
        ) : (
          <EmptyState icon={<Inbox className="size-10" aria-hidden="true" />} title={t('admin.stock.documentsLabel')} />
        )}
      </div>
    </StockDocsNavContext.Provider>
  )
}
