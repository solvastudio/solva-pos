import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useToast } from '~/components/ui'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { stockDocDetailPath, stockDocListPath } from '~/lib/admin-nav/stock-docs'
import { stockSkusByIdsQueryOptions } from '~/queries/stock.queries'
import { StockDocPageHeader } from './StockDocPageHeader'
import { TransferForm } from './TransferForm'
import { useStockBackTarget } from './stock-doc-route'
import { copyTransferToForm, type TransferCopySource } from './transfer-form-state'
import { useStockDocNavigate } from './use-stock-doc-navigate'

export interface TransferFormPageProps {
  /** The transfer to copy (`?copyFrom=`), already loaded by the route. */
  copySource?: TransferCopySource
  back: string | undefined
}

const LIST = stockDocListPath('transfers')

export function TransferFormPage({ copySource, back }: TransferFormPageProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const goTo = useStockDocNavigate()
  const backTarget = useStockBackTarget(back, LIST)
  const { slug } = useCurrentTenant()
  // Only the SKU of the source line is needed to tell whether it is still active; the route loader already cached it.
  const copySkuIds = copySource ? [...new Set(copySource.lines.map((l) => l.skuId))] : []
  const copySkusQuery = useQuery({
    ...stockSkusByIdsQueryOptions(slug, copySkuIds),
    enabled: copySkuIds.length > 0,
  })

  // Computed once when the page opens; the form reads its start values only once.
  const [copy] = useState(() =>
    copySource ? copyTransferToForm(copySource, new Set((copySkusQuery.data ?? []).map((s) => s.skuId))) : null,
  )
  const skippedToast = useRef(false)
  useEffect(() => {
    if (!copy || copy.skippedLines === 0 || skippedToast.current) return
    skippedToast.current = true
    toast.show({ tone: 'info', message: t('admin.stock.copy.skippedLines', { count: copy.skippedLines }) })
  }, [copy, toast, t])

  return (
    <div className="flex flex-col gap-4">
      <StockDocPageHeader title={t('admin.stock.transferFormTitle')} back={back} fallback={LIST} />
      <TransferForm
        initial={copy?.init ?? null}
        onSaved={(saved) =>
          void goTo(stockDocDetailPath('transfers', saved.id), {
            replace: true,
            ignoreBlocker: true,
            search: { back },
          })
        }
        onClose={() => void goTo(backTarget.path, { search: backTarget.search })}
      />
    </div>
  )
}
