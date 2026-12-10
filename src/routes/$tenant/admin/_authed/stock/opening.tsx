import { createFileRoute } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { OpeningBalanceForm } from '~/components/admin/stock/OpeningBalanceForm'
import { StockDocPageHeader } from '~/components/admin/stock/StockDocPageHeader'
import { adminGuard } from '~/lib/admin-nav/guard'

export const Route = createFileRoute('/$tenant/admin/_authed/stock/opening')({
  beforeLoad: (ctx) => adminGuard('stockOpening')(ctx),
  component: AdminOpeningBalancePage,
})

/** Opening balance (DESIGN SCR-A20, BR-STK-052). */
function AdminOpeningBalancePage() {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-4">
      <StockDocPageHeader
        title={t('admin.stock.opening.title')}
        description={t('admin.stock.opening.description')}
        back={undefined}
        fallback="/admin/stock"
      />
      <OpeningBalanceForm />
    </div>
  )
}
