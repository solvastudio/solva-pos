import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useFormIssues } from '~/components/admin/stock/stock-shared'
import { previewProductCodeChangeFn } from '~/functions/catalog/catalog-read.fn'
import type { ProductCodeChangePreview } from '~/modules/catalog/shared'
import type { VariantProblem } from './use-product-form-fields'
import { useProductFormMutations, type UseProductFormMutationsArgs } from './use-product-form-mutations'

interface SaveVars {
  renameSkuPrefix?: boolean
}

type SaveField = 'name' | 'code' | 'categoryId' | 'baseUomId' | 'variants'

type UseProductSaveFlowArgs = Omit<UseProductFormMutationsArgs, 'setFormError' | 'setConfirmDeactivate'> & {
  /** Prefix of the input ids, used to focus the first field that blocks saving. */
  idPrefix: string
  /** Set when the variant draft cannot be saved. */
  variantProblem: VariantProblem | null
}

/**
 * Saving the Info form: checks the required fields, asks the confirmations that must come first
 * (SKU prefix rename, product type change, deactivation), then sends the request.
 */
export function useProductSaveFlow(args: UseProductSaveFlowArgs) {
  const { prod, fields, idPrefix, variantProblem } = args
  const { name, code, categoryId, baseUomId, productType, isActive } = fields
  const { t } = useTranslation()
  const [formError, setFormError] = useState<string | null>(null)
  const [checkingCode, setCheckingCode] = useState(false)
  const [confirmDeactivate, setConfirmDeactivate] = useState(false)
  // Save request parked until the user confirms deactivation or type change from the Info form.
  const [pendingSave, setPendingSave] = useState<SaveVars | null>(null)
  const [pendingTypeSave, setPendingTypeSave] = useState<SaveVars | null>(null)
  const [codePreview, setCodePreview] = useState<ProductCodeChangePreview | null>(null)
  const { saveMut, deactivateMut } = useProductFormMutations({
    ...args,
    setFormError,
    setConfirmDeactivate,
  })

  // In screen order: the first problem is the one that gets focus.
  const problems: Array<{ field: SaveField; inputId: string; message: string }> = []
  if (!name.trim()) {
    const message = t('validation.fieldRequired', { field: t('admin.catalog.nameLabel') })
    problems.push({ field: 'name', inputId: 'name', message })
  }
  if (!code.trim()) {
    const message = t('validation.fieldRequired', { field: t('admin.catalog.codeLabel') })
    problems.push({ field: 'code', inputId: 'code', message })
  }
  if (!categoryId) {
    const message = t('validation.selectRequired', { field: t('admin.catalog.categoryLabel') })
    problems.push({ field: 'categoryId', inputId: 'category', message })
  }
  if (!baseUomId) {
    const message = t('validation.selectRequired', { field: t('admin.catalog.baseUomLabel') })
    problems.push({ field: 'baseUomId', inputId: 'base-uom', message })
  }
  if (variantProblem) {
    const inputId = `variant-${variantProblem.input}-${variantProblem.row ?? 0}`
    problems.push({ field: 'variants', inputId, message: variantProblem.message })
  }
  const form = useFormIssues(
    problems.map((p) => ({ field: p.field, focusId: `${idPrefix}-${p.inputId}` })),
  )
  const fieldErrors: Record<string, string> = Object.fromEntries(
    problems.filter((p) => form.has(p.field)).map((p) => [p.field, p.message]),
  )

  /** Single entry point for saving the Info form; inserts confirmation dialogs when needed. */
  function requestSave(vars: SaveVars, opts: { typeConfirmed?: boolean } = {}) {
    if (prod && productType !== prod.productType && !opts.typeConfirmed) {
      setPendingTypeSave(vars)
      return
    }
    if (prod && prod.isActive && !isActive) {
      setPendingSave(vars)
      return
    }
    saveMut.mutate(vars)
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setFormError(null)
    if (!form.guard()) return

    if (prod && prod.hasVariants && code.trim() !== prod.code) {
      // Counts as saving, so a second click cannot start a second save while the server answers.
      setCheckingCode(true)
      try {
        const preview = await previewProductCodeChangeFn({
          data: { productId: prod.id, newCode: code.trim() },
        })
        if (preview.plan.rename.length > 0 || preview.plan.skipped.length > 0) {
          setCodePreview(preview)
          return
        }
      } catch (err) {
        setFormError(err instanceof Error ? err.message : String(err))
        return
      } finally {
        setCheckingCode(false)
      }
    }
    requestSave({})
  }

  return {
    fieldErrors,
    formError,
    handleSubmit,
    saving: saveMut.isPending || checkingCode,
    askDeactivate: () => setConfirmDeactivate(true),
    /** State of the "deactivate product?" dialog. */
    deactivation: {
      open: confirmDeactivate || pendingSave !== null,
      loading: deactivateMut.isPending || saveMut.isPending,
      cancel: () => {
        setConfirmDeactivate(false)
        setPendingSave(null)
      },
      confirm: () => {
        if (pendingSave) {
          const vars = pendingSave
          setPendingSave(null)
          saveMut.mutate(vars)
          return
        }
        deactivateMut.mutate()
      },
    },
    /** State of the "rename SKU codes too?" dialog. */
    skuPrefix: {
      preview: codePreview,
      cancel: () => setCodePreview(null),
      choose: (renameSkuPrefix: boolean) => {
        setCodePreview(null)
        requestSave({ renameSkuPrefix })
      },
    },
    /** State of the "change product type?" dialog. */
    typeChange: {
      open: pendingTypeSave !== null,
      cancel: () => setPendingTypeSave(null),
      confirm: () => {
        const vars = pendingTypeSave ?? {}
        setPendingTypeSave(null)
        requestSave(vars, { typeConfirmed: true })
      },
    },
  }
}

export type ProductSaveFlow = ReturnType<typeof useProductSaveFlow>
