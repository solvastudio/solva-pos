import { createFileRoute } from '@tanstack/react-router'
import { StockDocumentsPanel } from '~/components/admin/stock/StockDocumentsPanel'
import { adminGuard } from '~/lib/admin-nav/guard'

export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents')({
  beforeLoad: adminGuard('stockDocuments'),
  component: AdminStockDocumentsPage,
})

/** SCR-A06 documents tab: goods receipt, transfers, stocktake, and suppliers. */
function AdminStockDocumentsPage() {
  const { session } = Route.useRouteContext()
  const perms = session?.permissions ?? []
  return (
    <StockDocumentsPanel
      canManage={perms.includes('inventory.manage')}
      canManageSuppliers={perms.includes('supplier.manage')}
      canCostAdjust={perms.includes('inventory.cost_adjust')}
      canStockAdjust={perms.includes('inventory.stock_adjust')}
      canViewCost={perms.includes('inventory.view_cost')}
      businessType={session?.businessType ?? 'BOTH'}
    />
  )
}
