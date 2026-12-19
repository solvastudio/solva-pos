import { useMutation } from '@tanstack/react-query'
import type { Dispatch, SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { useToast } from '~/components/ui'
import { postGrFn, saveGrDraftFn } from '~/functions/inventory/stock-write.fn'
import { toGrDraftInput, type GrFormState } from './gr-form-state'
import type { StockFormCallbacks, StockFormWarning } from './stock-doc-types'
import {
  unwrapAction,
  useStockErrorToast,
  useStockInvalidate,
  type KnownSku,
} from './stock-shared'

export interface UseGrMutationsArgs {
  state: GrFormState
  effectiveSupplierId: string
  /** Resolves the known SKUs of the given ids (fetching unknown ones); needed for base units and tax defaults. */
  ensure: (ids: readonly string[]) => Promise<KnownSku[]>
  setState: Dispatch<SetStateAction<GrFormState>>
  setDocNo: (docNo: string) => void
  setWarnings: (warnings: readonly StockFormWarning[]) => void
  setConfirmPostId: (id: string | null) => void
  markSaved: () => void
  onSaved: StockFormCallbacks['onSaved']
  onPosted: StockFormCallbacks['onPosted']
}

/** Save draft, save-before-post and post requests of the goods receipt form. */
export function useGrMutations({
  state,
  effectiveSupplierId,
  ensure,
  setState,
  setDocNo,
  setWarnings,
  setConfirmPostId,
  markSaved,
  onSaved,
  onPosted,
}: UseGrMutationsArgs) {
  const { t } = useTranslation()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()

  const saveDraftPayload = async () =>
    toGrDraftInput({ ...state, supplierId: effectiveSupplierId }, await ensure(state.lines.map((l) => l.skuId)))

  const saveMut = useMutation({
    mutationFn: async () => unwrapAction(await saveGrDraftFn({ data: await saveDraftPayload() })),
    onSuccess: async (res) => {
      setState((cur) => ({ ...cur, id: res.id, supplierId: cur.supplierId || effectiveSupplierId }))
      setDocNo(res.docNo)
      setWarnings(res.warnings)
      markSaved()
      toast.show({ tone: 'success', message: t('admin.stock.gr.draftSaved', { docNo: res.docNo }) })
      await invalidate()
      onSaved({ id: res.id, docNo: res.docNo, warnings: res.warnings })
    },
    onError: showStockError,
  })

  const preparePostMut = useMutation({
    mutationFn: async () => unwrapAction(await saveGrDraftFn({ data: await saveDraftPayload() })),
    onSuccess: (res) => {
      markSaved()
      setState((cur) => ({ ...cur, id: res.id, supplierId: cur.supplierId || effectiveSupplierId }))
      setDocNo(res.docNo)
      setWarnings(res.warnings)
      setConfirmPostId(res.id)
    },
    onError: showStockError,
  })

  const postMut = useMutation({
    mutationFn: async (id: string) => unwrapAction(await postGrFn({ data: { id } })),
    onSuccess: async (res, id) => {
      setConfirmPostId(null)
      toast.show({ tone: 'success', message: t('admin.stock.grPosted', { docNo: res.docNo }) })
      await invalidate()
      onPosted({ id, docNo: res.docNo })
    },
    onError: (err) => {
      setConfirmPostId(null)
      showStockError(err)
    },
  })

  return { saveMut, preparePostMut, postMut }
}
