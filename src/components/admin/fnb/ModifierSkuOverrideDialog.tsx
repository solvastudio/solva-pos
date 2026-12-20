import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Dialog, useToast } from '~/components/ui'
import { setModifierSkuOverrideFn } from '~/functions/catalog/modifier.fn'
import { useFormIssues } from '~/hooks/use-form-issues'
import { useTranslate } from '~/hooks/use-translate'
import type { SkuModifierOptionView } from '~/modules/catalog/shared'
import { qk } from '~/queries/keys'
import {
  ingredientIssues,
  toIngredientDrafts,
  toIngredientInputs,
  type IngredientDraft,
} from './modifier-ingredient-draft'
import { ModifierIngredientsEditor } from './ModifierIngredientsEditor'

export interface ModifierSkuOverrideDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  tenantSlug: string
  menuSkuId: string
  option: SkuModifierOptionView | null
}

export function ModifierSkuOverrideDialog({
  open,
  onOpenChange,
  tenantSlug,
  menuSkuId,
  option,
}: ModifierSkuOverrideDialogProps) {
  const { t } = useTranslation()
  const translate = useTranslate()
  const toast = useToast()
  const queryClient = useQueryClient()

  const [rows, setRows] = useState<IngredientDraft[]>([])
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  useEffect(() => {
    if (!open || !option) return
    setRows(toIngredientDrafts(option.overrideIngredients ?? option.defaultIngredients))
    setErrorMsg(null)
  }, [open, option])

  // Recomputed on every render (do not memoize): useFormIssues reads the current list.
  const form = useFormIssues(ingredientIssues(rows, 'ovr'))

  const saveMut = useMutation({
    retry: 0,
    mutationFn: () =>
      setModifierSkuOverrideFn({
        data: {
          menuSkuId,
          modifierId: option!.modifierId,
          ingredients: toIngredientInputs(rows),
        },
      }),
    onSuccess: (res) => {
      if (!res.ok) {
        setErrorMsg(translate(res.errorKey, res.errorParams))
        return
      }
      queryClient.invalidateQueries({ queryKey: qk.skuModifierOptions(tenantSlug, menuSkuId) })
      queryClient.invalidateQueries({ queryKey: qk.modifierGroups(tenantSlug) })
      toast.show({ tone: 'success', message: t('admin.modifier.overrideSaved') })
      onOpenChange(false)
    },
    onError: (err) => setErrorMsg(err.message),
  })

  if (!option) return null

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('admin.modifier.overrideDialogTitle', { name: option.modifierName })}
      size="lg"
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (!form.guard()) return
          saveMut.mutate()
        }}
      >
        <p className="text-body-sm text-ink-soft">{t('admin.modifier.overrideDialogHint')}</p>
        {option.overrideIngredients === null && option.defaultIngredients.length > 0 ? (
          <p role="status" className="text-body-sm text-info-ink">
            {t('admin.modifier.overrideStartedFromDefault')}
          </p>
        ) : null}
        {errorMsg ? (
          <p role="alert" className="text-body text-danger-ink">
            {errorMsg}
          </p>
        ) : null}

        <ModifierIngredientsEditor
          tenantSlug={tenantSlug}
          excludeMenuSkuId={menuSkuId}
          idPrefix="ovr"
          rows={rows}
          onRowsChange={setRows}
          saved={[...option.defaultIngredients, ...(option.overrideIngredients ?? [])]}
          hasIssue={form.has}
          emptyText={t('admin.modifier.overrideEmptyList')}
        />

        <div className="mt-2 flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" loading={saveMut.isPending}>
            {t('common.save')}
          </Button>
        </div>
      </form>
    </Dialog>

  )
}
