import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Button,
  Dialog,
  Field,
  Input,
  Switch,
  useToast,
} from '~/components/ui'
import { ModifierConfirmDialog } from './ModifierConfirmDialog'
import {
  ingredientIssues,
  toIngredientDrafts,
  toIngredientInputs,
  type IngredientDraft,
  type IngredientIssueField,
} from './modifier-ingredient-draft'
import { ModifierIngredientsEditor } from './ModifierIngredientsEditor'
import { createModifierFn, updateModifierFn } from '~/functions/catalog/modifier.fn'
import { useFormIssues, type FormIssue } from '~/hooks/use-form-issues'
import { useTranslate } from '~/hooks/use-translate'
import type { ModifierView } from '~/modules/catalog/shared'
import { qk } from '~/queries/keys'

/** A form field that failed validation; ingredient quantity rows are keyed by their index. */
type OptionIssueField =
  | 'name'
  | 'priceDelta'
  | 'sortOrder'
  | 'maxQty'
  | IngredientIssueField

const INTEGER_PATTERN = /^-?\d+$/

function isSafeIntegerText(text: string): boolean {
  return INTEGER_PATTERN.test(text) && Number.isSafeInteger(Number(text))
}

/** True for a plain whole number within [min, max]. */
function isIntegerInRange(text: string, min: number, max: number): boolean {
  if (!/^\d+$/.test(text.trim())) return false
  const n = Number(text)
  return n >= min && n <= max
}

export interface ModifierDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  tenantSlug: string
  productId: string
  groupId: string
  editing: ModifierView | null
  selectionType: 'SINGLE' | 'MULTI'
  sharedProductCount?: number
  groupName?: string
}

export function ModifierDialog({
  open,
  onOpenChange,
  tenantSlug,
  productId,
  groupId,
  editing,
  selectionType,
  sharedProductCount = 0,
  groupName = '',
}: ModifierDialogProps) {
  const { t } = useTranslation()
  const translate = useTranslate()
  const toast = useToast()
  const queryClient = useQueryClient()

  const [name, setName] = useState('')
  const [priceDeltaStr, setPriceDeltaStr] = useState('0')
  const [sortOrderStr, setSortOrderStr] = useState('0')
  const [isActive, setIsActive] = useState(true)
  const [isDefault, setIsDefault] = useState(false)
  const [maxQtyStr, setMaxQtyStr] = useState('1')
  const [ingredients, setIngredients] = useState<IngredientDraft[]>([])
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [confirmShared, setConfirmShared] = useState(false)

  const priceText = priceDeltaStr.trim()
  const sortText = sortOrderStr.trim()
  const issues: FormIssue<OptionIssueField>[] = []
  if (!name.trim()) issues.push({ field: 'name', focusId: 'mod-opt-name' })
  if (priceText === '' || !isSafeIntegerText(priceText)) {
    issues.push({ field: 'priceDelta', focusId: 'mod-opt-delta' })
  }
  if (sortText !== '' && !isSafeIntegerText(sortText)) {
    issues.push({ field: 'sortOrder', focusId: 'mod-opt-sort' })
  }
  if (selectionType === 'MULTI' && !isIntegerInRange(maxQtyStr, 1, 99)) {
    issues.push({ field: 'maxQty', focusId: 'mod-opt-maxqty' })
  }
  issues.push(...ingredientIssues(ingredients, 'mod-opt'))
  const form = useFormIssues(issues)
  const resetIssues = useEffectEvent(() => form.reset())

  const nameError = form.has('name')
    ? t('validation.fieldRequired', { field: t('admin.modifier.optionNameLabel') })
    : undefined
  const priceDeltaError = form.has('priceDelta')
    ? priceText === ''
      ? t('validation.fieldRequired', { field: t('admin.modifier.priceDeltaLabel') })
      : t('admin.modifier.priceDeltaInvalid')
    : undefined
  const sortOrderError = form.has('sortOrder') ? t('admin.modifier.sortOrderInvalid') : undefined
  const maxQtyError = form.has('maxQty') ? t('admin.modifier.maxQtyInvalid') : undefined

  useEffect(() => {
    if (!open) return
    if (editing) {
      setName(editing.name)
      setPriceDeltaStr(String(editing.priceDelta))
      setSortOrderStr(String(editing.sortOrder))
      setIsActive(editing.isActive)
      setIsDefault(editing.isDefault)
      setMaxQtyStr(String(editing.maxQty))
      setIngredients(toIngredientDrafts(editing.ingredients))
    } else {
      setName('')
      setPriceDeltaStr('0')
      setSortOrderStr('0')
      setIsActive(true)
      setIsDefault(false)
      setMaxQtyStr('1')
      setIngredients([])
    }
    setErrorMsg(null)
    setConfirmShared(false)
    resetIssues()
  }, [open, editing])

  const saveMut = useMutation({
    retry: 0,
    mutationFn: async () => {
      // `form.guard()` has already rejected anything that is not a whole number.
      const priceDelta = Number(priceText)
      const sortOrder = sortText === '' ? 0 : Number(sortText)
      const mappedIngredients = toIngredientInputs(ingredients)

      // Send only what the group type allows; the other value is left as stored (BR-FNB-020/021).
      const typeFields =
        selectionType === 'SINGLE'
          ? { isDefault: isActive && isDefault }
          : { maxQty: Number.parseInt(maxQtyStr, 10) }

      if (editing) {
        return updateModifierFn({
          data: {
            id: editing.id,
            name: name.trim(),
            priceDelta,
            sortOrder,
            isActive,
            ...typeFields,
            ingredients: mappedIngredients,
          },
        })
      }
      return createModifierFn({
        data: {
          modifierGroupId: groupId,
          name: name.trim(),
          priceDelta,
          sortOrder,
          isActive,
          ...typeFields,
          ingredients: mappedIngredients,
        },
      })
    },
    onSuccess: (res) => {
      if (!res.ok) {
        setErrorMsg(translate(res.errorKey, res.errorParams))
        return
      }
      queryClient.invalidateQueries({ queryKey: qk.productModifierGroups(tenantSlug, productId) })
      queryClient.invalidateQueries({ queryKey: qk.modifierGroups(tenantSlug) })
      toast.show({ tone: 'success', message: t('admin.modifier.saved') })
      onOpenChange(false)
    },
    onError: (err) => setErrorMsg(err.message),
    onSettled: () => setConfirmShared(false),
  })

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? t('admin.modifier.optionDialogEdit') : t('admin.modifier.optionDialogAdd')}
      size="lg"
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (!form.guard()) return
          if (sharedProductCount > 1) {
            setConfirmShared(true)
            return
          }
          saveMut.mutate()
        }}
      >
        {errorMsg ? (
          <p role="alert" className="text-body text-danger-ink">
            {errorMsg}
          </p>
        ) : null}

        <Field label={t('admin.modifier.optionNameLabel')} htmlFor="mod-opt-name" error={nameError}>
          <Input
            id="mod-opt-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            aria-required
            invalid={Boolean(nameError)}
          />
        </Field>

        <div className="grid grid-cols-2 gap-4">
          <Field
            label={t('admin.modifier.priceDeltaLabel')}
            htmlFor="mod-opt-delta"
            hint={t('admin.modifier.priceDeltaHint')}
            error={priceDeltaError}
          >
            <Input
              id="mod-opt-delta"
              type="number"
              step={100}
              value={priceDeltaStr}
              onChange={(e) => setPriceDeltaStr(e.target.value)}
              aria-required
              invalid={Boolean(priceDeltaError)}
            />
          </Field>
          <Field label={t('admin.modifier.sortOrderLabel')} htmlFor="mod-opt-sort" error={sortOrderError}>
            <Input
              id="mod-opt-sort"
              type="number"
              value={sortOrderStr}
              onChange={(e) => setSortOrderStr(e.target.value)}
              invalid={Boolean(sortOrderError)}
            />
          </Field>
        </div>

        <Switch
          id="mod-opt-active"
          label={t('admin.modifier.activeLabel')}
          checked={isActive}
          onCheckedChange={(next) => {
            setIsActive(next)
            if (!next) setIsDefault(false)
          }}
        />

        {selectionType === 'SINGLE' ? (
          <div className="flex flex-col gap-1">
            <Switch
              id="mod-opt-default"
              label={t('admin.modifier.defaultLabel')}
              checked={isActive && isDefault}
              disabled={!isActive}
              onCheckedChange={setIsDefault}
            />
            <p className="text-caption text-ink-soft">{t('admin.modifier.defaultHint')}</p>
          </div>
        ) : (
          <Field
            label={t('admin.modifier.maxQtyLabel')}
            htmlFor="mod-opt-maxqty"
            hint={t('admin.modifier.maxQtyHint')}
            error={maxQtyError}
          >
            <Input
              id="mod-opt-maxqty"
              inputMode="numeric"
              value={maxQtyStr}
              invalid={form.has('maxQty')}
              onChange={(e) => setMaxQtyStr(e.target.value)}
            />
          </Field>
        )}

        <ModifierIngredientsEditor
          tenantSlug={tenantSlug}
          idPrefix="mod-opt"
          rows={ingredients}
          onRowsChange={setIngredients}
          saved={editing?.ingredients ?? []}
          hasIssue={form.has}
          note={
            editing && editing.overrideSkuCount > 0 ? (
              <p role="status" className="text-body-sm text-ink-soft">
                {t('admin.modifier.overrideUsedByNote', { count: editing.overrideSkuCount })}
              </p>
            ) : null
          }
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
      <ModifierConfirmDialog
        open={confirmShared}
        title={t('admin.modifier.confirmSharedSaveTitle', { count: sharedProductCount })}
        description={t('admin.modifier.confirmSharedSaveBody', { name: groupName, count: sharedProductCount })}
        confirmLabel={t('admin.modifier.confirmSharedSaveAction')}
        loading={saveMut.isPending}
        onCancel={() => setConfirmShared(false)}
        onConfirm={() => saveMut.mutate()}
      />
    </Dialog>


  )
}
