import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useToast } from '~/components/ui'
import type { BusinessType } from '~/lib/business-type'
import { stockDocDetailPath, stockDocEditPath, stockDocListPath } from '~/lib/admin-nav/stock-docs'
import type { AdjFormState } from './adj-form-state'
import { AdjForm } from './AdjForm'
import { StockDocPageHeader } from './StockDocPageHeader'
import { useStockBackTarget } from './stock-doc-route'
import { useStockDocNavigate } from './use-stock-doc-navigate'

export interface AdjFormPageProps {
  mode: 'new' | 'edit'
  /** The draft to edit, or the already-built copy for a new document; `null` for an empty form. */
  initial: AdjFormState | null
  draftDocNo: string | null
  /** Lines skipped while copying (toast shown once). */
  skippedLines?: number
  canViewCost: boolean
  businessType: BusinessType
  back: string | undefined
}

const LIST = stockDocListPath('stock-adjustments')

export function AdjFormPage({
  mode,
  initial,
  draftDocNo,
  skippedLines = 0,
  canViewCost,
  businessType,
  back,
}: AdjFormPageProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const goTo = useStockDocNavigate()
  const backTarget = useStockBackTarget(back, LIST)
  const skippedToast = useRef(false)
  useEffect(() => {
    if (skippedLines === 0 || skippedToast.current) return
    skippedToast.current = true
    toast.show({ tone: 'info', message: t('admin.stock.copy.skippedLines', { count: skippedLines }) })
  }, [skippedLines, toast, t])

  const title =
    mode === 'edit' && draftDocNo
      ? t('admin.stock.adj.editTitle', { docNo: draftDocNo })
      : t('admin.stock.adj.formTitle')

  return (
    <div className="flex flex-col gap-4">
      <StockDocPageHeader title={title} back={back} fallback={LIST} />
      <AdjForm
        initial={initial}
        draftDocNo={draftDocNo}
        canViewCost={canViewCost}
        businessType={businessType}
        onSaved={(saved) => {
          if (mode === 'new') {
            void goTo(stockDocEditPath('stock-adjustments', saved.id), {
              replace: true,
              ignoreBlocker: true,
              search: { back },
            })
          }
        }}
        onPosted={(posted) =>
          void goTo(stockDocDetailPath('stock-adjustments', posted.id), {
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
