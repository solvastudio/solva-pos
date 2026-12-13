import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Chip, Dialog, EmptyState, Field, Input, PencilLine, Plus, Switch, Trash2, useToast } from '~/components/ui'
import { deleteUomFn, saveUomFn } from '~/functions/catalog/catalog-write.fn'
import { useFormIssues } from '~/hooks/use-form-issues'
import { createUomSchema, type UomView } from '~/modules/catalog/shared'
import { qk } from '~/queries/keys'

export interface UomManagerProps {
  tenantSlug: string
  uoms: readonly UomView[]
  canManage: boolean
}

interface UomFormProps {
  tenantSlug: string
  /** Null adds a unit; otherwise the form edits that one. */
  editing: UomView | null
  /** Set when the form sits in a dialog: called on cancel and after saving. */
  onClose?: () => void
}

function UomForm({ tenantSlug, editing, onClose }: UomFormProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()
  const idPrefix = useId()
  const [code, setCode] = useState(editing?.code ?? '')
  const [name, setName] = useState(editing?.name ?? '')
  const [allowFraction, setAllowFraction] = useState(editing?.allowFraction ?? false)
  const [formError, setFormError] = useState<string | null>(null)

  const codeError = !code.trim()
    ? t('validation.fieldRequired', { field: t('admin.catalog.uomCodeLabel') })
    : createUomSchema.shape.code.safeParse(code).success
      ? undefined
      : t('admin.catalog.uomCodeInvalid')
  const form = useFormIssues(codeError ? [{ field: 'code', focusId: `${idPrefix}-code` }] : [])

  const saveMut = useMutation({
    retry: 0,
    mutationFn: async () =>
      saveUomFn({
        data: editing
          ? { id: editing.id, code: code.trim().toLowerCase(), name: name.trim(), allowFraction }
          : { code: code.trim().toLowerCase(), name: name.trim(), allowFraction },
      }),
    onSuccess: (res) => {
      if (!res.ok) {
        setFormError(t(res.errorKey as never))
        return
      }
      setFormError(null)
      queryClient.invalidateQueries({ queryKey: qk.uoms(tenantSlug) })
      toast.show({ tone: 'success', message: t('admin.settings.saved') })
      if (onClose) {
        onClose()
        return
      }
      form.reset()
      setCode('')
      setName('')
      setAllowFraction(false)
    },
    onError: (err) => setFormError(err.message),
  })

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!form.guard()) return
    saveMut.mutate()
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field
          label={t('admin.catalog.uomCodeLabel')}
          htmlFor={`${idPrefix}-code`}
          error={form.has('code') ? codeError : undefined}
        >
          <Input
            id={`${idPrefix}-code`}
            value={code}
            invalid={form.has('code')}
            onChange={(e) => setCode(e.target.value.toLowerCase())}
            maxLength={12}
            disabled={saveMut.isPending}
          />
        </Field>
        <Field
          label={t('admin.catalog.uomNameLabel')}
          htmlFor={`${idPrefix}-name`}
          hint={t('admin.catalog.uomNameHint')}
        >
          <Input
            id={`${idPrefix}-name`}
            value={name}
            placeholder={code.trim() || undefined}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            disabled={saveMut.isPending}
          />
        </Field>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Switch
          label={t('admin.catalog.allowFractionLabel')}
          checked={allowFraction}
          onCheckedChange={setAllowFraction}
        />
        <div className="flex items-center gap-2">
          {onClose ? (
            <Button type="button" variant="secondary" onClick={onClose}>
              {t('common.cancel')}
            </Button>
          ) : null}
          <Button
            type="submit"
            loading={saveMut.isPending}
            leadingIcon={!editing ? <Plus className="size-4" aria-hidden="true" /> : undefined}
          >
            {editing ? t('common.save') : t('admin.catalog.addUom')}
          </Button>
        </div>
      </div>
      {formError ? (
        <p role="alert" className="text-body text-danger-ink">
          {formError}
        </p>
      ) : null}
    </form>
  )
}

export function UomManager({ tenantSlug, uoms, canManage }: UomManagerProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<UomView | null>(null)
  const [deleting, setDeleting] = useState<UomView | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const deleteMut = useMutation({
    retry: 0,
    mutationFn: async (id: string) => deleteUomFn({ data: { id } }),
    onSuccess: (res) => {
      setDeleting(null)
      if (!res.ok) {
        setDeleteError(t(res.errorKey as never))
        return
      }
      setDeleteError(null)
      queryClient.invalidateQueries({ queryKey: qk.uoms(tenantSlug) })
    },
    onError: (err) => {
      setDeleting(null)
      setDeleteError(err.message)
    },
  })

  return (
    <section className="flex flex-col gap-4">
      <h3 className="text-h3 font-semibold text-ink">{t('admin.catalog.uomSectionTitle')}</h3>
      {canManage ? <UomForm tenantSlug={tenantSlug} editing={null} /> : null}

      {deleteError ? (
        <p role="alert" className="text-body text-danger-ink">
          {deleteError}
        </p>
      ) : null}

      {uoms.length === 0 ? <EmptyState title={t('admin.catalog.uomEmpty')} className="p-4" /> : null}
      <ul className="divide-y divide-line rounded-sm border border-line bg-surface empty:hidden">
        {uoms.map((u) => (
          <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="font-mono text-body font-semibold text-ink">{u.code}</span>
              <span className="truncate text-body text-ink-soft">{u.name}</span>
              {u.allowFraction ? (
                <Chip status="synced" size="sm" label={t('admin.catalog.allowFractionLabel')} />
              ) : null}
            </div>
            {canManage ? (
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setEditing(u)}
                >
                  <PencilLine className="size-4" />
                  {t('common.edit')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setDeleting(u)}
                >
                  <Trash2 className="size-4" />
                  {t('admin.catalog.deleteAction')}
                </Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>

      <Dialog
        open={Boolean(editing)}
        onOpenChange={(open) => {
          if (!open) setEditing(null)
        }}
        title={t('admin.catalog.editUomTitle')}
      >
        {editing ? (
          <UomForm key={editing.id} tenantSlug={tenantSlug} editing={editing} onClose={() => setEditing(null)} />
        ) : null}
      </Dialog>

      <Dialog
        open={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title={t('admin.catalog.deleteAction')}
      >
        <p className="text-body text-ink-soft">{deleting ? `${deleting.code} - ${deleting.name}` : null}</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => setDeleting(null)}>
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            variant="danger"
            loading={deleteMut.isPending}
            onClick={() => deleting && deleteMut.mutate(deleting.id)}
          >
            {t('admin.catalog.deleteAction')}
          </Button>
        </div>
      </Dialog>
    </section>
  )
}
