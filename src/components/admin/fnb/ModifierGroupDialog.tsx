import { useTranslation } from 'react-i18next'
import { Button, Dialog, Field, FieldError, Input, Select, Switch } from '~/components/ui'
import type { ModifierSelectionType } from '~/lib/contracts'

export interface ModifierGroupDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** True when an existing group is being edited, false when a new one is added. */
  editing: boolean
  dirty: boolean
  onDirty: () => void
  error: string | null
  name: string
  onNameChange: (value: string) => void
  selectionType: ModifierSelectionType
  onSelectionTypeChange: (value: ModifierSelectionType) => void
  minSelect: string
  onMinSelectChange: (value: string) => void
  maxSelect: string
  onMaxSelectChange: (value: string) => void
  active: boolean
  onActiveChange: (value: boolean) => void
  nameError: string | undefined
  minError: string | undefined
  maxError: string | undefined
  saving: boolean
  onSubmit: () => void
}

/** Form to add or edit a modifier group (name, selection rule, active flag). */
export function ModifierGroupDialog({
  open,
  onOpenChange,
  editing,
  dirty,
  onDirty,
  error,
  name,
  onNameChange,
  selectionType,
  onSelectionTypeChange,
  minSelect,
  onMinSelectChange,
  maxSelect,
  onMaxSelectChange,
  active,
  onActiveChange,
  nameError,
  minError,
  maxError,
  saving,
  onSubmit,
}: ModifierGroupDialogProps) {
  const { t } = useTranslation()
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        editing ? t('admin.modifier.groupDialogEdit') : t('admin.modifier.groupDialogAdd')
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
        onChange={onDirty}
        onSubmit={(e) => {
          e.preventDefault()
          onSubmit()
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
            onChange={(e) => onNameChange(e.target.value)}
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
              onSelectionTypeChange(val as ModifierSelectionType)
            onDirty()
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
              onChange={(e) => onMinSelectChange(e.target.value)}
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
              onChange={(e) => onMaxSelectChange(e.target.value)}
              invalid={Boolean(maxError)}
            />
          </Field>
        </div>

        <Switch
          id="mod-grp-active"
          label={active ? t('admin.tables.statusActive') : t('admin.tables.statusInactive')}
          checked={active}
          onCheckedChange={(v) => {
            onActiveChange(v)
            onDirty()
          }}
        />

        <div className="mt-2 flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" loading={saving}>
            {t('common.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
