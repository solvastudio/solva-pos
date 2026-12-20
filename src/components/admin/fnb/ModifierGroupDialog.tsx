import { useMutation } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Dialog, Field, FieldError, Input, Select, Switch } from '~/components/ui'
import {
  createModifierGroupFn,
  linkModifierGroupProductFn,
  updateModifierGroupFn,
} from '~/functions/catalog/modifier.fn'
import { useFormIssues, type FormIssue } from '~/hooks/use-form-issues'
import { useTranslate } from '~/hooks/use-translate'
import type { ModifierSelectionType } from '~/lib/contracts'
import type { ProductModifierGroupView } from '~/modules/catalog/shared'
import { ModifierConfirmDialog } from './ModifierConfirmDialog'

export interface ModifierGroupDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  productId: string
  /** The group being edited; `null` adds a new group and links it to the product. */
  group: ProductModifierGroupView | null
  /** Sort order of the link created for a new group. */
  nextSortOrder: number
  onSaved: () => void
}

/** Add or edit a modifier group (name, selection rule, active flag). */
export function ModifierGroupDialog({
  open,
  onOpenChange,
  productId,
  group,
  nextSortOrder,
  onSaved,
}: ModifierGroupDialogProps) {
  const { t } = useTranslation()
  const translate = useTranslate()
  const [name, setName] = useState('')
  const [selectionType, setSelectionType] = useState<ModifierSelectionType>('MULTI')
  const [minSelect, setMinSelect] = useState('0')
  const [maxSelect, setMaxSelect] = useState('')
  const [active, setActive] = useState(true)
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmShared, setConfirmShared] = useState(false)

  const minText = minSelect.trim() || '0'
  const maxText = maxSelect.trim()
  const minNotInt = !/^\d+$/.test(minText)
  const minTooHigh = selectionType === 'SINGLE' && Number(minText) > 1
  const maxInvalid =
    maxText !== '' && (!/^\d+$/.test(maxText) || (!minNotInt && Number(maxText) < Number(minText)))
  const issues: FormIssue<'name' | 'min' | 'max'>[] = []
  if (!name.trim()) issues.push({ field: 'name', focusId: 'mod-grp-name' })
  if (minNotInt || minTooHigh) issues.push({ field: 'min', focusId: 'mod-grp-min' })
  if (maxInvalid) issues.push({ field: 'max', focusId: 'mod-grp-max' })
  const form = useFormIssues(issues)
  const nameError = form.has('name')
    ? t('validation.fieldRequired', { field: t('admin.modifier.groupNameLabel') })
    : undefined
  const minError = form.has('min')
    ? t(minNotInt ? 'admin.modifier.selectNotInteger' : 'admin.modifier.singleMinInvalid')
    : undefined
  const maxError = form.has('max')
    ? t(/^\d+$/.test(maxText) ? 'admin.modifier.maxBelowMin' : 'admin.modifier.selectNotInteger')
    : undefined

  const resetForm = useEffectEvent(() => {
    setName(group?.name ?? '')
    setSelectionType(group?.selectionType ?? 'MULTI')
    setMinSelect(String(group?.minSelect ?? 0))
    setMaxSelect(group?.maxSelect == null ? '' : String(group.maxSelect))
    setActive(group?.isActive ?? true)
    setDirty(false)
    setError(null)
    setConfirmShared(false)
    form.reset()
  })
  useEffect(() => {
    if (open) resetForm()
  }, [open, group])

  const saveMut = useMutation({
    retry: 0,
    mutationFn: async () => {
      const input = {
        name: name.trim(),
        selectionType,
        minSelect: Number(minText),
        maxSelect: maxText === '' ? null : Number(maxText),
        isActive: active,
      }
      if (group) return updateModifierGroupFn({ data: { id: group.modifierGroupId, ...input } })
      const created = await createModifierGroupFn({ data: input })
      if (!created.ok) return created
      return linkModifierGroupProductFn({
        data: { modifierGroupId: created.data.id, productId, sortOrder: nextSortOrder },
      })
    },
    onSuccess: (res) => {
      if (!res.ok) {
        setError(translate(res.errorKey, res.errorParams))
        return
      }
      onOpenChange(false)
      onSaved()
    },
    onError: (err) => setError(err.message),
    onSettled: () => setConfirmShared(false),
  })

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        group ? t('admin.modifier.groupDialogEdit') : t('admin.modifier.groupDialogAdd')
      }
      size="md"
      variant="sheet"
      dirty={dirty}
      onOpenAutoFocus={(e) => {
        e.preventDefault()
        document.getElementById('mod-grp-name')?.focus()
      }}
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        onChange={() => setDirty(true)}
        onSubmit={(e) => {
          e.preventDefault()
          setError(null)
          if (!form.guard()) return
          if (group && group.linkedProductCount > 1) {
            setConfirmShared(true)
            return
          }
          saveMut.mutate()
        }}
      >
        {error ? (
          <div role="alert">
            <FieldError>{error}</FieldError>
          </div>
        ) : null}

        <Field label={t('admin.modifier.groupNameLabel')} htmlFor="mod-grp-name" error={nameError}>
          <Input
            id="mod-grp-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            aria-required
            invalid={Boolean(nameError)}
          />
        </Field>

        <Field label={t('admin.modifier.selectionTypeLabel')} htmlFor="mod-grp-type">
          <Select
            id="mod-grp-type"
            ariaLabel={t('admin.modifier.selectionTypeLabel')}
            value={selectionType}
            onValueChange={(val) => {
              setSelectionType(val as ModifierSelectionType)
              setDirty(true)
            }}
            options={[
              { value: 'SINGLE', label: t('admin.modifier.selectionSINGLE') },
              { value: 'MULTI', label: t('admin.modifier.selectionMULTI') },
            ]}
          />
        </Field>

        <div className="grid grid-cols-2 gap-4">
          <Field label={t('admin.modifier.minSelectLabel')} htmlFor="mod-grp-min" error={minError}>
            <Input
              id="mod-grp-min"
              inputMode="numeric"
              value={minSelect}
              onChange={(e) => setMinSelect(e.target.value)}
              invalid={Boolean(minError)}
            />
          </Field>
          <Field
            label={t('admin.modifier.maxSelectLabel')}
            htmlFor="mod-grp-max"
            hint={t('admin.modifier.maxSelectHint')}
            error={maxError}
          >
            <Input
              id="mod-grp-max"
              inputMode="numeric"
              value={maxSelect}
              onChange={(e) => setMaxSelect(e.target.value)}
              invalid={Boolean(maxError)}
            />
          </Field>
        </div>

        <Switch
          id="mod-grp-active"
          label={active ? t('admin.tables.statusActive') : t('admin.tables.statusInactive')}
          checked={active}
          onCheckedChange={(v) => {
            setActive(v)
            setDirty(true)
          }}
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
        title={t('admin.modifier.confirmSharedSaveTitle', { count: group?.linkedProductCount ?? 0 })}
        description={t('admin.modifier.confirmSharedSaveBody', {
          name: group?.name ?? '',
          count: group?.linkedProductCount ?? 0,
        })}
        confirmLabel={t('admin.modifier.confirmSharedSaveAction')}
        loading={saveMut.isPending}
        onCancel={() => setConfirmShared(false)}
        onConfirm={() => saveMut.mutate()}
      />
    </Dialog>
  )
}
