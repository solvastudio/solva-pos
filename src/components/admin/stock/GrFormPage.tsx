import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useToast } from '~/components/ui'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import {
  stockDocDetailPath,
  stockDocEditPath,
  stockDocListPath,
} from '~/lib/admin-nav/stock-docs'
import { stockSkusByIdsQueryOptions, stockSuppliersQueryOptions } from '~/queries/stock.queries'
import { copyGrToDraft, type GrDetailLike, type GrFormState } from './gr-form-state'
import { GrForm } from './GrForm'
import { StockDocPageHeader } from './StockDocPageHeader'
import { useStockBackTarget, useStockWarnings } from './stock-doc-route'
import { useStockDocNavigate } from './use-stock-doc-navigate'

export interface GrFormPageProps {
  /** `new` creates a document, `edit` changes a saved draft. */
  mode: 'new' | 'edit'
  /** The draft to edit (mode `edit`); `null` for a new document. */
  initial: GrFormState | null
  draftDocNo: string | null
  /** The document to copy (mode `new` with `?copyFrom=`). */
  copyDetail?: GrDetailLike
  canViewCost: boolean
  /** The validated `?back` value of the page. */
  back: string | undefined
}

const LIST = stockDocListPath('receipts')

/** Page around `GrForm`: title, back link, and the navigation that follows save, post, close, and cancel. */
export function GrFormPage({ mode, initial, draftDocNo, copyDetail, canViewCost, back }: GrFormPageProps) {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const goTo = useStockDocNavigate()
  const warnings = useStockWarnings()
  const backTarget = useStockBackTarget(back, LIST)
  // Only the SKUs of the source lines are needed to tell which are still active; the route loader already cached them.
  const copySkuIds = copyDetail ? [...new Set(copyDetail.lines.map((l) => l.skuId))] : []
  const copySkusQuery = useQuery({
    ...stockSkusByIdsQueryOptions(slug, copySkuIds),
    enabled: copySkuIds.length > 0,
  })
  const suppliersQuery = useQuery(stockSuppliersQueryOptions(slug, true))

  // A copy is computed once, when the form opens (the form reads its start state only once).
  const [copy] = useState(() =>
    copyDetail
      ? copyGrToDraft(copyDetail, {
          activeSkuIds: new Set((copySkusQuery.data ?? []).map((s) => s.skuId)),
          activeSupplierIds: new Set((suppliersQuery.data ?? []).filter((s) => s.active).map((s) => s.id)),
        })
      : null,
  )
  const skippedToast = useRef(false)
  useEffect(() => {
    if (!copy || copy.skippedLines === 0 || skippedToast.current) return
    skippedToast.current = true
    toast.show({ tone: 'info', message: t('admin.stock.copy.skippedLines', { count: copy.skippedLines }) })
  }, [copy, toast, t])

  const title =
    mode === 'edit' && draftDocNo
      ? t('admin.stock.gr.editTitle', { docNo: draftDocNo })
      : t('admin.stock.grFormTitle')

  return (
    <div className="flex flex-col gap-4">
      <StockDocPageHeader title={title} back={back} fallback={LIST} />
      <GrForm
        initial={copy?.state ?? initial}
        draftDocNo={draftDocNo}
        copyNotice={copy?.supplierCleared ? 'supplierCleared' : null}
        canViewCost={canViewCost}
        initialWarnings={warnings}
        onSaved={(saved) => {
          // The first save of a new document moves the URL to the edit page of the draft.
          if (mode === 'new') {
            void goTo(stockDocEditPath('receipts', saved.id), {
              replace: true,
              ignoreBlocker: true,
              search: { back },
              state: { stockWarnings: saved.warnings },
            })
          }
        }}
        onPosted={(posted) =>
          void goTo(stockDocDetailPath('receipts', posted.id), {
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
