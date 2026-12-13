import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Chip, Dialog, EmptyState, Field, Input, PencilLine, Plus, Select, Trash2, useToast } from '~/components/ui'
import { deleteCategoryFn, saveCategoryFn } from '~/functions/catalog/catalog-write.fn'
import { useFormIssues, type FormIssue } from '~/hooks/use-form-issues'
import { CATEGORY_TAX_CODE, type CategoryTaxCode } from '~/lib/contracts/enums'
import type { CategoryView } from '~/modules/catalog/shared'
import { qk } from '~/queries/keys'
import { useDualTaxState } from './use-dual-tax-state'

export interface CategoryManagerProps {
  tenantSlug: string
  categories: readonly CategoryView[]
  canManage: boolean
}

export function CategoryManager({ tenantSlug, categories, canManage }: CategoryManagerProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()
  const idPrefix = useId()
  const [name, setName] = useState('')
  const [parentId, setParentId] = useState<string>('')
  const [taxCode, setTaxCode] = useState<string>('')
  const [editing, setEditing] = useState<CategoryView | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<CategoryView | null>(null)

  const { hasDualTaxOutlet } = useDualTaxState(tenantSlug)
  const roots = categories.filter((c) => c.parentId === null)
  const catMap = new Map(categories.map((c) => [c.id, c]))
  const isRoot = parentId === ''

  const nameMissing = !name.trim()
  const taxMissing = hasDualTaxOutlet && isRoot && taxCode === ''
  const issues: FormIssue<'name' | 'tax'>[] = []
  if (nameMissing) issues.push({ field: 'name', focusId: `${idPrefix}-name` })
  if (taxMissing) issues.push({ field: 'tax', focusId: `${idPrefix}-tax` })
  const form = useFormIssues(issues)
  const nameError =
    form.has('name') ? t('validation.fieldRequired', { field: t('admin.catalog.categoryNameLabel') }) : undefined
  const taxError = form.has('tax') ? t('admin.catalog.categoryTaxRequiredShort') : undefined
  const taxOptions = [
    { value: '', label: isRoot ? t('admin.catalog.categoryTaxUnset') : t('admin.catalog.categoryTaxInherit') },
    ...CATEGORY_TAX_CODE.map((c) => ({ value: c, label: t(`admin.catalog.taxCode${c}` as never) })),
  ]

  const saveMut = useMutation({
    retry: 0,
    mutationFn: async () =>
      saveCategoryFn({
        data: editing
          ? {
              id: editing.id,
              name: name.trim(),
              parentId: parentId || null,
              taxCode: taxCode === '' ? null : (taxCode as CategoryTaxCode),
            }
          : {
              name: name.trim(),
              parentId: parentId || null,
              sortOrder: categories.length,
              taxCode: taxCode === '' ? null : (taxCode as CategoryTaxCode),
            },
      }),
    onSuccess: (res) => {
      if (!res.ok) {
        setFormError(String(t(res.errorKey as never, (res.errorParams ?? {}) as never)))
        return
      }
      setFormError(null)
      form.reset()
      setEditing(null)
      setName('')
      setParentId('')
      setTaxCode('')
      queryClient.invalidateQueries({ queryKey: qk.categories(tenantSlug) })
      toast.show({ tone: 'success', message: t('admin.settings.saved') })
    },
    onError: (err) => setFormError(err.message),
  })

  const deleteMut = useMutation({
    retry: 0,
    mutationFn: async (id: string) => deleteCategoryFn({ data: { id } }),
    onSuccess: (res) => {
      if (!res.ok) {
        setFormError(String(t(res.errorKey as never, (res.errorParams ?? {}) as never)))
        setDeleting(null)
        return
      }
      setDeleting(null)
      queryClient.invalidateQueries({ queryKey: qk.categories(tenantSlug) })
    },
    onError: (err) => {
      setFormError(err.message)
      setDeleting(null)
    },
  })

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!form.guard()) return
    saveMut.mutate()
  }

  return (
    <section className="flex flex-col gap-4">
      <h3 className="text-h3 font-semibold text-ink">{t('admin.catalog.categorySectionTitle')}</h3>
      {canManage ? (
        <form
          onSubmit={handleSubmit}
          noValidate
          className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2"
        >
          <Field
            label={t('admin.catalog.categoryNameLabel')}
            htmlFor={`${idPrefix}-name`}
            error={nameError}
            className="min-w-0"
          >
            <Input
              id={`${idPrefix}-name`}
              value={name}
              invalid={Boolean(nameError)}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              disabled={saveMut.isPending}
            />
          </Field>
          <Field
            label={t('admin.catalog.parentCategoryLabel')}
            htmlFor={`${idPrefix}-parent`}
            className="min-w-0"
          >
            <Select
              id={`${idPrefix}-parent`}
              value={parentId}
              onValueChange={setParentId}
              options={[
                { value: '', label: t('admin.catalog.noParent') },
                ...roots
                  .filter((r) => !editing || r.id !== editing.id)
                  .map((r) => ({ value: r.id, label: r.name })),
              ]}
            />
          </Field>
          <Field
            label={t('admin.catalog.categoryTaxLabel')}
            htmlFor={`${idPrefix}-tax`}
            hint={t('admin.catalog.categoryTaxHint')}
            error={taxError}
            className="min-w-0"
          >
            <Select
              id={`${idPrefix}-tax`}
              value={taxCode}
              onValueChange={setTaxCode}
              invalid={Boolean(taxError)}
              options={taxOptions}
              disabled={saveMut.isPending}
            />
          </Field>
          <div className="flex items-center justify-end gap-2 sm:col-span-2">
            <Button
              type="submit"
              loading={saveMut.isPending}
              leadingIcon={!editing ? <Plus className="size-4" aria-hidden="true" /> : undefined}
            >
              {editing ? t('common.save') : t('admin.catalog.addCategory')}
            </Button>
            {editing ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setEditing(null)
                  setName('')
                  setParentId('')
                  setTaxCode('')
                  form.reset()
                }}
              >
                {t('common.cancel')}
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}

      {formError ? (
        <p role="alert" className="text-body text-danger-ink">
          {formError}
        </p>
      ) : null}

      {categories.length === 0 ? <EmptyState title={t('admin.catalog.categoryEmpty')} className="p-4" /> : null}
      <ul className="divide-y divide-line rounded-sm border border-line bg-surface empty:hidden">
        {categories.map((cat) => {
          const parent = cat.parentId ? catMap.get(cat.parentId) : null
          return (
            <li key={cat.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="truncate text-body font-medium text-ink">{cat.name}</span>
                {parent ? <Chip status="tag" size="sm" label={parent.name} /> : null}
                {cat.taxCode ? (
                  <Chip status="tag" size="sm" label={t(`admin.catalog.taxCode${cat.taxCode}` as never)} />
                ) : hasDualTaxOutlet && !cat.parentId ? (
                  <Chip status="pending" size="sm" label={t('admin.catalog.categoryTaxUnset')} />
                ) : null}
              </div>
              {canManage ? (
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setEditing(cat)
                      setName(cat.name)
                      setParentId(cat.parentId ?? '')
                      setTaxCode(cat.taxCode ?? '')
                      form.reset()
                    }}
                  >
                    <PencilLine className="size-4" />
                    {t('common.edit')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setDeleting(cat)}
                  >
                    <Trash2 className="size-4" />
                    {t('admin.catalog.deleteAction')}
                  </Button>
                </div>
              ) : null}
            </li>
          )
        })}
      </ul>

      <Dialog
        open={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title={t('admin.catalog.deleteAction')}
      >
        <p className="text-body text-ink-soft">{deleting?.name}</p>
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
