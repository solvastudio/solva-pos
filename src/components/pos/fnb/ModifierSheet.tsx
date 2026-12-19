import { type FormEvent, useEffect, useEffectEvent, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import type { BillItemModifierInput } from '~/lib/contracts'
import { Button } from '~/components/ui/Button'
import { Minus, Plus } from '~/components/ui/icons'
import { Dialog } from '~/components/ui/Dialog'
import { Field } from '~/components/ui/Field'
import { Input } from '~/components/ui/Input'
import { formatMoney, toMoney } from '~/lib/kernel'
import { computeModifierDeltaSum } from '~/modules/fnb/shared'
import type { ProductModifierGroupWithOptions } from '~/pos/data/table.repo'
import type { ModifierGroupRecord, ModifierRecord } from '~/pos/db/types'

export interface ModifierSheetProps {
  open: boolean
  mode: 'ADD' | 'EDIT'
  itemName: string
  baseUnitPrice: number
  groups: readonly ProductModifierGroupWithOptions[]
  initialSelected?: readonly BillItemModifierInput[]
  initialQty?: string
  initialNote?: string
  onOpenChange: (open: boolean) => void
  onSubmit: (selection: {
    modifiers: BillItemModifierInput[]
    qtyInput: string
    note: string
  }) => void | Promise<void>
}

function formatDeltaLabel(delta: number, locale: 'id-ID' | 'en-US'): string {
  if (delta === 0) return ''
  const abs = formatMoney(toMoney(Math.abs(delta)), locale)
  return delta > 0 ? `+${abs}` : `-${abs}`
}

/** Minimum number of options the cashier must pick: the rule capped by what is actually available (BR-FNB-016). */
export function effectiveMinSelect(minSelect: number, activeOptionCount: number): number {
  return Math.min(minSelect, activeOptionCount)
}

/** How many times the cashier may pick an option: always 1 in a SINGLE group (BR-FNB-021). */
export function optionMaxQty(group: ModifierGroupRecord, mod: ModifierRecord): number {
  if (group.selection_type === 'SINGLE') return 1
  return Math.max(1, mod.max_qty ?? 1)
}

/** Sum of the selected quantities of a group's options. */
function groupTotalQty(
  options: readonly ModifierRecord[],
  selectedByModId: ReadonlyMap<string, number>,
): number {
  let total = 0
  for (const opt of options) total += selectedByModId.get(opt.id) ?? 0
  return total
}

export function validateModifierSelections(
  groups: readonly ProductModifierGroupWithOptions[],
  selectedByModId: ReadonlyMap<string, number>,
): boolean {
  for (const { group, options } of groups) {
    const total = groupTotalQty(options, selectedByModId)
    // Selectable capacity: SINGLE offers one pick, MULTI the sum of the options' max quantities.
    const capacity =
      group.selection_type === 'SINGLE'
        ? options.length
        : options.reduce((sum, opt) => sum + optionMaxQty(group, opt), 0)
    if (total < effectiveMinSelect(group.min_select, capacity)) return false
    if (group.selection_type === 'SINGLE' && total > 1) return false
    if (group.max_select !== null && total > group.max_select) return false
    for (const opt of options) {
      if ((selectedByModId.get(opt.id) ?? 0) > optionMaxQty(group, opt)) return false
    }
  }
  return true
}

const EMPTY_SELECTED: readonly BillItemModifierInput[] = []

export function ModifierSheet({
  open,
  mode,
  itemName,
  baseUnitPrice,
  groups,
  initialSelected = EMPTY_SELECTED,
  initialQty = '1',
  initialNote = '',
  onOpenChange,
  onSubmit,
}: ModifierSheetProps) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const noteId = useId()

  const [selected, setSelected] = useState<Map<string, number>>(new Map())
  const [qtyInput, setQtyInput] = useState(initialQty)
  const [note, setNote] = useState(initialNote)

  // Fill the form on open only: the parent passes new objects whenever a sync re-renders it.
  const fillForm = useEffectEvent(() => {
    const next = new Map<string, number>()
    for (const m of initialSelected) {
      next.set(m.modifier_id, m.qty)
    }
    // A new item starts from each SINGLE group's default option; editing keeps the saved choice (BR-FNB-020).
    if (mode === 'ADD' && initialSelected.length === 0) {
      for (const entry of groups) {
        if (entry.group.selection_type !== 'SINGLE') continue
        const def = entry.options.find((opt) => opt.is_default === true)
        if (def) next.set(def.id, 1)
      }
    }
    setSelected(next)
    setQtyInput(initialQty)
    setNote(initialNote)
  })
  useEffect(() => {
    if (open) fillForm()
  }, [open])

  const optionById = useMemo(() => {
    const map = new Map<string, { group: ModifierGroupRecord; mod: ModifierRecord }>()
    for (const entry of groups) {
      for (const opt of entry.options) {
        map.set(opt.id, { group: entry.group, mod: opt })
      }
    }
    return map
  }, [groups])

  const selectedList: BillItemModifierInput[] = useMemo(() => {
    const list: BillItemModifierInput[] = []
    for (const [modId, qty] of selected.entries()) {
      if (qty <= 0) continue
      const found = optionById.get(modId)
      if (!found) continue
      list.push({
        modifier_id: modId,
        name: found.mod.name,
        price_delta: toMoney(found.mod.price_delta),
        qty,
      })
    }
    return list
  }, [optionById, selected])

  const unitPrice = useMemo(() => {
    const delta = computeModifierDeltaSum(selectedList)
    return Math.max(0, baseUnitPrice + delta)
  }, [baseUnitPrice, selectedList])

  const valid = validateModifierSelections(groups, selected)

  function toggleOption(groupEntry: ProductModifierGroupWithOptions, mod: ModifierRecord) {
    setSelected((prev) => {
      const next = new Map(prev)
      if (groupEntry.group.selection_type === 'SINGLE') {
        const wasSelected = (prev.get(mod.id) ?? 0) > 0
        for (const opt of groupEntry.options) {
          next.delete(opt.id)
        }
        // An optional single-choice group can be emptied again by tapping the chosen option (BR-FNB-014).
        const optional =
          effectiveMinSelect(groupEntry.group.min_select, groupEntry.options.length) === 0
        if (wasSelected && optional) return next
        next.set(mod.id, 1)
        return next
      }

      if ((next.get(mod.id) ?? 0) > 0) {
        next.delete(mod.id)
        return next
      }
      const max = groupEntry.group.max_select
      if (max !== null && groupTotalQty(groupEntry.options, next) + 1 > max) return next
      next.set(mod.id, 1)
      return next
    })
  }

  /** Steps the quantity of a selected MULTI option by +1/-1 within its max quantity and the group limit. */
  function changeOptionQty(
    groupEntry: ProductModifierGroupWithOptions,
    mod: ModifierRecord,
    delta: 1 | -1,
  ) {
    setSelected((prev) => {
      const cur = prev.get(mod.id) ?? 0
      if (cur <= 0) return prev
      const target = cur + delta
      if (target < 1 || target > optionMaxQty(groupEntry.group, mod)) return prev
      const max = groupEntry.group.max_select
      if (delta === 1 && max !== null && groupTotalQty(groupEntry.options, prev) + 1 > max) return prev
      const next = new Map(prev)
      next.set(mod.id, target)
      return next
    })
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!valid) return
    void onSubmit({ modifiers: selectedList, qtyInput, note: note.trim() })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('pos.bill.modifierTitle', { name: itemName })}
      size="md"
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex max-h-80 flex-col gap-4 overflow-y-auto pr-1">
          {groups.map((entry) => {
            const minReq = effectiveMinSelect(entry.group.min_select, entry.options.length)
            return (
              <fieldset key={entry.group.id} className="flex flex-col gap-2">
                <legend className="flex items-center gap-2 text-label font-semibold text-ink">
                  <span>{entry.group.name}</span>
                  {minReq > 0 ? (
                    <span className="text-caption font-normal text-warning-ink">
                      {t('pos.bill.modifierRequiredHint', { min: minReq })}
                    </span>
                  ) : null}
                  {entry.group.max_select !== null ? (
                    <span className="text-caption font-normal text-ink-soft">
                      {t('pos.bill.modifierMaxHint', { max: entry.group.max_select })}
                    </span>
                  ) : null}
                  {entry.group.selection_type === 'SINGLE' && minReq === 0 ? (
                    <span className="text-caption font-normal text-ink-soft">
                      {t('pos.bill.modifierTapAgainHint')}
                    </span>
                  ) : null}
                </legend>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {entry.options.map((mod) => {
                    const qty = selected.get(mod.id) ?? 0
                    const checked = qty > 0
                    const deltaTxt = formatDeltaLabel(mod.price_delta, locale)
                    const maxQty = optionMaxQty(entry.group, mod)
                    const isSingle = entry.group.selection_type === 'SINGLE'
                    return (
                      <div
                        key={mod.id}
                        className="flex min-h-11 items-center gap-2 rounded-card border border-line bg-surface px-3 py-2 text-body-sm hover:border-action has-[:checked]:border-action has-[:checked]:bg-primary-50"
                      >
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2">
                          <span className="flex items-center gap-2">
                            <input
                              type={isSingle ? 'radio' : 'checkbox'}
                              name={`mod-group-${entry.group.id}`}
                              checked={checked}
                              onChange={isSingle ? () => undefined : () => toggleOption(entry, mod)}
                              onClick={isSingle ? () => toggleOption(entry, mod) : undefined}
                              className="size-4 accent-action"
                            />
                            <span className="font-medium text-ink">{mod.name}</span>
                          </span>
                          {deltaTxt ? (
                            <span className="font-mono text-caption text-ink-soft tabular-nums">
                              {deltaTxt}
                            </span>
                          ) : null}
                        </label>
                        {!isSingle && maxQty > 1 && checked ? (
                          <div
                            role="group"
                            aria-label={t('pos.bill.modifierQtyGroup', { name: mod.name })}
                            className="flex items-center gap-1"
                          >
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              aria-label={t('pos.bill.modifierQtyDecrease', { name: mod.name })}
                              disabled={qty <= 1}
                              onClick={() => changeOptionQty(entry, mod, -1)}
                            >
                              <Minus className="size-4" aria-hidden="true" />
                            </Button>
                            <span className="min-w-6 text-center font-mono tabular-nums text-ink">{qty}</span>
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              aria-label={t('pos.bill.modifierQtyIncrease', { name: mod.name })}
                              disabled={qty >= maxQty}
                              onClick={() => changeOptionQty(entry, mod, 1)}
                            >
                              <Plus className="size-4" aria-hidden="true" />
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              </fieldset>
            )
          })}

          {mode === 'ADD' ? (
            <Field htmlFor={noteId} label={t('pos.bill.modifierNoteLabel')}>
              <Input
                id={noteId}
                value={note}
                maxLength={200}
                onChange={(e) => setNote(e.target.value)}
              />
            </Field>
          ) : null}
        </div>

        <div className="flex items-center justify-between border-t border-line pt-3">
          <div className="font-mono text-h3 font-semibold text-ink tabular-nums">
            {formatMoney(toMoney(unitPrice), locale)}
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" size="md" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" size="md" disabled={!valid}>
              {mode === 'ADD' ? t('pos.bill.modifierAddButton') : t('pos.bill.modifierSaveButton')}
            </Button>
          </div>
        </div>
      </form>
    </Dialog>
  )
}
