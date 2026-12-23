import { useMutation } from '@tanstack/react-query'
import { useState, type Dispatch, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { useToast } from '~/components/ui'
import { postAdjFn, previewAdjFn, saveAdjDraftFn } from '~/functions/inventory/stock-write.fn'
import type { SkuPickerOption } from '~/modules/catalog/shared'
import { toAdjDraftInput, type AdjFormState } from './adj-form-state'
import type { AdjPostResultView, StockFormCallbacks } from './stock-doc-types'
import { unwrapAction, useStockErrorToast, useStockInvalidate } from './stock-shared'

/** Save draft, preview and post of a stock adjustment. */
export function useAdjMutations({
  state,
  skus,
  setState,
  markSaved,
  draftDocNo,
  onSaved,
  onPosted,
}: {
  state: AdjFormState
  skus: readonly SkuPickerOption[]
  setState: Dispatch<SetStateAction<AdjFormState>>
  markSaved: () => void
  draftDocNo: string | null
  onSaved: StockFormCallbacks['onSaved']
  onPosted: StockFormCallbacks['onPosted']
}) {
  const { t } = useTranslation()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const [docNo, setDocNo] = useState<string | null>(draftDocNo)
  const [previewResult, setPreviewResult] = useState<AdjPostResultView | null>(null)

  const saveMut = useMutation({
    mutationFn: async () => unwrapAction(await saveAdjDraftFn({ data: toAdjDraftInput(state, skus) })),
    onSuccess: async (res) => {
      setState((cur) => ({ ...cur, id: res.id }))
      setDocNo(res.docNo)
      markSaved()
      toast.show({ tone: 'success', message: t('admin.stock.adj.draftSaved', { docNo: res.docNo }) })
      await invalidate()
      onSaved({ id: res.id, docNo: res.docNo })
    },
    onError: showStockError,
  })

  const preparePostMut = useMutation({
    mutationFn: async () => {
      const saved = unwrapAction(await saveAdjDraftFn({ data: toAdjDraftInput(state, skus) }))
      const preview = unwrapAction(await previewAdjFn({ data: { id: saved.id } }))
      return { savedId: saved.id, docNo: saved.docNo, preview }
    },
    onSuccess: ({ savedId, docNo: savedDocNo, preview }) => {
      markSaved()
      setState((cur) => ({ ...cur, id: savedId }))
      setDocNo(savedDocNo)
      setPreviewResult(preview)
    },
    onError: showStockError,
  })

  const postMut = useMutation({
    mutationFn: async (id: string) => unwrapAction(await postAdjFn({ data: { id } })),
    onSuccess: async (res, id) => {
      setPreviewResult(null)
      toast.show({ tone: 'success', message: t('admin.stock.adj.posted', { docNo: res.docNo }) })
      await invalidate()
      onPosted({ id, docNo: res.docNo })
    },
    onError: (err) => {
      setPreviewResult(null)
      showStockError(err)
    },
  })

  return { saveMut, preparePostMut, postMut, docNo, previewResult, setPreviewResult }
}
