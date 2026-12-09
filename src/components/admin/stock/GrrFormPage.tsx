import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { stockDocDetailPath, stockDocEditPath, stockDocListPath } from '~/lib/admin-nav/stock-docs'
import { grLineNetStatesQueryOptions } from '~/queries/stock.queries'
import { copyGrrToDraft, type GrrFormState } from './grr-form-state'
import { GrrForm } from './GrrForm'
import { StockDocPageHeader } from './StockDocPageHeader'
import type { GrrDetailView as GrrDetailData } from './stock-doc-types'
import { useStockBackTarget } from './stock-doc-route'
import { useStockDocNavigate } from './use-stock-doc-navigate'

export interface GrrFormPageProps {
  mode: 'new' | 'edit'
  initial: GrrFormState | null
  draftDocNo: string | null
  /** The canceled document to copy (mode `new` with `?copyFrom=`). */
  copyDetail?: GrrDetailData
  /** Goods receipt chosen before the form opens (`?goodsReceiptId=`). */
  goodsReceiptId?: string
  canViewCost: boolean
  back: string | undefined
}

const LIST = stockDocListPath('purchase-returns')

export function GrrFormPage({
  mode,
  initial,
  draftDocNo,
  copyDetail,
  goodsReceiptId,
  canViewCost,
  back,
}: GrrFormPageProps) {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const goTo = useStockDocNavigate()
  const backTarget = useStockBackTarget(back, LIST)
  const netStates = useQuery({
    ...grLineNetStatesQueryOptions(slug, copyDetail?.goodsReceiptId ?? ''),
    enabled: copyDetail !== undefined,
  })
  const [copy] = useState(() =>
    copyDetail && netStates.data ? copyGrrToDraft(copyDetail, netStates.data) : null,
  )
  const title =
    mode === 'edit' && draftDocNo
      ? t('admin.stock.grr.editTitle', { docNo: draftDocNo })
      : t('admin.stock.grr.formTitle')

  return (
    <div className="flex flex-col gap-4">
      <StockDocPageHeader title={title} back={back} fallback={LIST} />
      <GrrForm
        initial={copy?.state ?? initial}
        draftDocNo={draftDocNo}
        goodsReceiptId={goodsReceiptId}
        canViewCost={canViewCost}
        onSaved={(saved) => {
          if (mode === 'new') {
            void goTo(stockDocEditPath('purchase-returns', saved.id), {
              replace: true,
              ignoreBlocker: true,
              search: { back },
            })
          }
        }}
        onPosted={(posted) =>
          void goTo(stockDocDetailPath('purchase-returns', posted.id), {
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
