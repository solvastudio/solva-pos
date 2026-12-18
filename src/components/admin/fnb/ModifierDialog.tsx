import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Button,
  Dialog,
  Field,
  Input,
  Plus,
  QTY_INPUT_INVALID,
  QtyInput,
  Select,
  Switch,
  Trash2,
  useToast,
} from '~/components/ui'
import { SkuPickerDialog } from '~/components/admin/SkuPickerDialog'
import { createModifierFn, updateModifierFn } from '~/functions/catalog/modifier.fn'
import { searchIngredientOptionsFn } from '~/functions/catalog/recipe.fn'
import type { ModifierAdjustType } from '~/lib/contracts'
import type { ModifierView, SkuPickerOption } from '~/modules/catalog/shared'
import { qk } from '~/queries/keys'

interface DraftIngredient {
  ingredientSkuId: string
  adjustType: ModifierAdjustType
  qty: string
}

/** Which picker is open: adding rows, or replacing the ingredient of one row. */
type PickerTarget = { kind: 'add' } | { kind: 'replace'; index: number }

export interface ModifierDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  tenantSlug: string
  productId: string
  groupId: string
  editing: ModifierView | null
}

export function ModifierDialog({
  open,
  onOpenChange,
  tenantSlug,
  productId,
  groupId,
  editing,
}: ModifierDialogProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()

  const [name, setName] = useState('')
  const [priceDeltaStr, setPriceDeltaStr] = useState('0')
  const [sortOrderStr, setSortOrderStr] = useState('0')
  const [isActive, setIsActive] = useState(true)
  const [ingredients, setIngredients] = useState<DraftIngredient[]>([])
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [picker, setPicker] = useState<PickerTarget | null>(null)
  // Display data of ingredients picked in this session (saved ones come from `editing`).
  const [pickedMeta, setPickedMeta] = useState<Map<string, SkuPickerOption>>(() => new Map())

  useEffect(() => {
    if (!open) return
    if (editing) {
      setName(editing.name)
      setPriceDeltaStr(String(editing.priceDelta))
      setSortOrderStr(String(editing.sortOrder))
      setIsActive(editing.isActive)
      setIngredients(
        editing.ingredients.map((i) => ({
          ingredientSkuId: i.ingredientSkuId,
          adjustType: i.adjustType,
          qty: i.qty ?? '',
        })),
      )
    } else {
      setName('')
      setPriceDeltaStr('0')
      setSortOrderStr('0')
      setIsActive(true)
      setIngredients([])
    }
    setErrorMsg(null)
    setPicker(null)
    setPickedMeta(new Map())
  }, [open, editing])

  const metaBySkuId = useMemo(() => {
    const map = new Map<string, { label: string }>()
    for (const i of editing?.ingredients ?? []) {
      map.set(i.ingredientSkuId, {
        label: `${i.ingredientVariantLabel ? `${i.ingredientProductName} — ${i.ingredientVariantLabel}` : i.ingredientProductName} (${i.ingredientSkuCode}) — ${i.uomCode}`,
      })
    }
    for (const p of pickedMeta.values()) {
      const name = p.variantLabel ? `${p.productName} — ${p.variantLabel}` : p.productName
      map.set(p.skuId, { label: `${name} (${p.skuCode}) — ${p.baseUomCode}` })
    }
    return map
  }, [editing, pickedMeta])

  const usedSkuIds = useMemo(() => new Set(ingredients.map((i) => i.ingredientSkuId)), [ingredients])

  function applyPicked(picked: SkuPickerOption[]) {
    if (!picker || picked.length === 0) return
    setPickedMeta((prev) => {
      const next = new Map(prev)
      for (const p of picked) next.set(p.skuId, p)
      return next
    })
    if (picker.kind === 'replace') {
      const skuId = picked[0]!.skuId
      setIngredients((prev) => prev.map((item, i) => (i === picker.index ? { ...item, ingredientSkuId: skuId } : item)))
      return
    }
    setIngredients((prev) => {
      const used = new Set(prev.map((i) => i.ingredientSkuId))
      return [
        ...prev,
        ...picked
          .filter((p) => !used.has(p.skuId))
          .map((p) => ({ ingredientSkuId: p.skuId, adjustType: 'ADD' as ModifierAdjustType, qty: '1' })),
      ]
    })
  }

  const saveMut = useMutation({
    retry: 0,
    mutationFn: async () => {
      const priceDelta = Number.parseInt(priceDeltaStr || '0', 10)
      const sortOrder = Number.parseInt(sortOrderStr || '0', 10)
      if (!Number.isSafeInteger(priceDelta)) {
        throw new Error('Price delta must be an integer')
      }
      if (!Number.isInteger(sortOrder)) {
        throw new Error('Sort order must be an integer')
      }
      const mappedIngredients = ingredients
        .filter((i) => i.ingredientSkuId.length > 0)
        .map((i) => ({
          ingredientSkuId: i.ingredientSkuId,
          adjustType: i.adjustType,
          qty: i.adjustType === 'REMOVE' ? null : i.qty.trim(),
        }))

      if (editing) {
        return updateModifierFn({
          data: {
            id: editing.id,
            name: name.trim(),
            priceDelta,
            sortOrder,
            isActive,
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
          ingredients: mappedIngredients,
        },
      })
    },
    onSuccess: (res) => {
      if (!res.ok) {
        setErrorMsg(t(res.errorKey as never))
        return
      }
      queryClient.invalidateQueries({ queryKey: qk.productModifierGroups(tenantSlug, productId) })
      queryClient.invalidateQueries({ queryKey: qk.modifierGroups(tenantSlug) })
      toast.show({ tone: 'success', message: t('admin.modifier.saved') })
      onOpenChange(false)
    },
    onError: (err) => setErrorMsg(err.message),
  })

  return (
    <>
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? t('admin.modifier.optionDialogEdit') : t('admin.modifier.optionDialogAdd')}
      size="lg"
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          saveMut.mutate()
        }}
      >
        {errorMsg ? (
          <p role="alert" className="text-body text-danger-ink">
            {errorMsg}
          </p>
        ) : null}

        <Field label={t('admin.modifier.optionNameLabel')} htmlFor="mod-opt-name">
          <Input
            id="mod-opt-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            required
          />
        </Field>

        <div className="grid grid-cols-2 gap-4">
          <Field
            label={t('admin.modifier.priceDeltaLabel')}
            htmlFor="mod-opt-delta"
            hint={t('admin.modifier.priceDeltaHint')}
          >
            <Input
              id="mod-opt-delta"
              type="number"
              step={100}
              value={priceDeltaStr}
              onChange={(e) => setPriceDeltaStr(e.target.value)}
              required
            />
          </Field>
          <Field label={t('admin.modifier.sortOrderLabel')} htmlFor="mod-opt-sort">
            <Input
              id="mod-opt-sort"
              type="number"
              value={sortOrderStr}
              onChange={(e) => setSortOrderStr(e.target.value)}
            />
          </Field>
        </div>

        <Switch
          id="mod-opt-active"
          label={t('admin.modifier.activeLabel')}
          checked={isActive}
          onCheckedChange={setIsActive}
        />

        <div className="flex flex-col gap-3 rounded-sm border border-line bg-surface-sunken p-3">
          <div className="flex items-center justify-between">
            <span className="text-body font-medium text-ink">
              {t('admin.modifier.ingredientsTitle')}
            </span>
            <Button type="button" variant="secondary" size="sm" onClick={() => setPicker({ kind: 'add' })}>
              <Plus className="size-4" aria-hidden="true" />
              <span>{t('admin.modifier.addIngredientButton')}</span>
            </Button>
          </div>

          {ingredients.map((row, idx) => (
            <div key={idx} className="grid grid-cols-1 gap-2 md:grid-cols-12 md:items-center">
              <div className="flex flex-wrap items-center gap-2 md:col-span-5">
                <span className="min-w-0 break-words text-body text-ink">
                  {metaBySkuId.get(row.ingredientSkuId)?.label ?? row.ingredientSkuId}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setPicker({ kind: 'replace', index: idx })}
                >
                  {t('admin.skuPicker.changeItem')}
                </Button>
              </div>
              <div className="md:col-span-4">
                <Select
                  size="md"
                  ariaLabel={t('admin.modifier.adjustTypeLabel')}
                  value={row.adjustType}
                  onValueChange={(val) =>
                    setIngredients((prev) =>
                      prev.map((item, i) =>
                        i === idx
                          ? {
                              ...item,
                              adjustType: val as ModifierAdjustType,
                              qty: val === 'REMOVE' ? '' : item.qty || '1',
                            }
                          : item,
                      ),
                    )
                  }
                  options={[
                    { value: 'ADD', label: t('admin.modifier.adjustADD') },
                    { value: 'REDUCE', label: t('admin.modifier.adjustREDUCE') },
                    { value: 'REMOVE', label: t('admin.modifier.adjustREMOVE') },
                  ]}
                />
              </div>
              <div className="md:col-span-2">
                <QtyInput
                  ariaLabel={t('admin.modifier.qtyLabel')}
                  disabled={row.adjustType === 'REMOVE'}
                  value={row.adjustType === 'REMOVE' ? '' : row.qty}
                  onChange={(next) =>
                    setIngredients((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, qty: next } : item)),
                    )
                  }
                />
              </div>
              <div className="flex justify-end md:col-span-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={t('admin.recipe.removeRow')}
                  onClick={() => setIngredients((prev) => prev.filter((_, i) => i !== idx))}
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </Button>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-2 flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            disabled={saveMut.isPending || ingredients.some((i) => i.adjustType !== 'REMOVE' && i.qty === QTY_INPUT_INVALID)}
            loading={saveMut.isPending}
          >
            {t('common.save')}
          </Button>
        </div>
      </form>
    </Dialog>

      <SkuPickerDialog
        open={picker !== null}
        onOpenChange={(next) => {
          if (!next) setPicker(null)
        }}
        title={picker?.kind === 'replace' ? t('admin.skuPicker.titleReplace') : t('admin.skuPicker.titleIngredient')}
        mode={picker?.kind === 'replace' ? 'single' : 'multi'}
        queryKey={qk.ingredientSearch(tenantSlug)}
        fetchPage={({ search, offset }) => searchIngredientOptionsFn({ data: { search, offset } })}
        takenSkuIds={usedSkuIds}
        lockTaken
        onConfirm={applyPicked}
      />
    </>
  )
}
