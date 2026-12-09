import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { stockDocDetailPath, stockDocEditPath, stockDocListPath } from '~/lib/admin-nav/stock-docs'
import { grLineNetStatesQueryOptions } from '~/queries/stock.queries'
import { copyGraToDraft, type GraFormState } from './gra-form-state'
import { GraForm } from './GraForm'
import { StockDocPageHeader } from './StockDocPageHeader'
import type { GraDetailView as GraDetailData } from './stock-doc-types'
import { useStockBackTarget } from './stock-doc-route'
import { useStockDocNavigate } from './use-stock-doc-navigate'

export interface GraFormPageProps {
  mode: 'new' | 'edit'
  initial: GraFormState | null
  draftDocNo: string | null
  /** The canceled document to copy (mode `new` with `?copyFrom=`). */
  copyDetail?: GraDetailData
  /** Goods receipt chosen before the form opens (`?goodsReceiptId=`). */
  goodsReceiptId?: string
  canViewCost: boolean
  back: string | undefined
}

const LIST = stockDocListPath('gr-adjustments')

export function GraFormPage({
  mode,
  initial,
  draftDocNo,
  copyDetail,
  goodsReceiptId,
  canViewCost,
  back,
}: GraFormPageProps) {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const goTo = useStockDocNavigate()
  const backTarget = useStockBackTarget(back, LIST)
  // The route loader cached these before the page rendered, so the copy is computed from real data.
  const netStates = useQuery({
    ...grLineNetStatesQueryOptions(slug, copyDetail?.goodsReceiptId ?? ''),
    enabled: copyDetail !== undefined,
  })
  const [copy] = useState(() =>
    copyDetail && netStates.data ? copyGraToDraft(copyDetail, netStates.data) : null,
  )
  const title =
    mode === 'edit' && draftDocNo
      ? t('admin.stock.gra.editTitle', { docNo: draftDocNo })
      : t('admin.stock.gra.formTitle')

  return (
    <div className="flex flex-col gap-4">
      <StockDocPageHeader title={title} back={back} fallback={LIST} />
      <GraForm
        initial={copy?.state ?? initial}
        draftDocNo={draftDocNo}
        goodsReceiptId={goodsReceiptId}
        canViewCost={canViewCost}
        onSaved={(saved) => {
          if (mode === 'new') {
            void goTo(stockDocEditPath('gr-adjustments', saved.id), {
              replace: true,
              ignoreBlocker: true,
              search: { back },
            })
          }
        }}
        onPosted={(posted) =>
          void goTo(stockDocDetailPath('gr-adjustments', posted.id), {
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
