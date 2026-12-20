import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useToast } from '~/components/ui'
import { stockDocDetailPath, stockDocEditPath, stockDocListPath } from '~/lib/admin-nav/stock-docs'
import type { ProductionFormState } from './production-form-state'
import { ProductionForm } from './ProductionForm'
import { StockDocPageHeader } from './StockDocPageHeader'
import { useStockBackTarget } from './stock-doc-route'
import { useStockDocNavigate } from './use-stock-doc-navigate'

export interface ProductionFormPageProps {
  mode: 'new' | 'edit'
  initial: ProductionFormState | null
  draftDocNo: string | null
  copied?: boolean
  canViewCost: boolean
  back: string | undefined
}

const LIST = stockDocListPath('production-orders')

export function ProductionFormPage({
  mode,
  initial,
  draftDocNo,
  copied = false,
  canViewCost,
  back,
}: ProductionFormPageProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const goTo = useStockDocNavigate()
  const backTarget = useStockBackTarget(back, LIST)
  const copyToastShown = useRef(false)
  useEffect(() => {
    if (!copied || copyToastShown.current) return
    copyToastShown.current = true
    toast.show({ tone: 'info', message: t('admin.stock.production.copyNotice') })
  }, [copied, toast, t])

  const title =
    mode === 'edit' && draftDocNo
      ? t('admin.stock.production.editTitle', { docNo: draftDocNo })
      : t('admin.stock.production.formTitle')

  return (
    <div className="flex flex-col gap-4">
      <StockDocPageHeader title={title} back={back} fallback={LIST} />
      <ProductionForm
        initial={initial}
        draftDocNo={draftDocNo}
        canViewCost={canViewCost}
        onSaved={(saved) => {
          if (mode === 'new') {
            void goTo(stockDocEditPath('production-orders', saved.id), {
              replace: true,
              ignoreBlocker: true,
              search: { back },
            })
          }
        }}
        onPosted={(posted) =>
          void goTo(stockDocDetailPath('production-orders', posted.id), {
            replace: true,
            ignoreBlocker: true,
            search: { back },
          })
        }
        onClose={() => void goTo(backTarget.path, { search: backTarget.search })}
        onCanceled={() =>
          void goTo(backTarget.path, { replace: true, ignoreBlocker: true, search: backTarget.search })
        }
      />
    </div>
  )
}
