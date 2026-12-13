import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Chip, Dialog, EmptyState, Field, Input, PencilLine, Plus, Select, Trash2, useToast } from '~/components/ui'
import { deleteCategoryFn, saveCategoryFn } from '~/functions/catalog/catalog-write.fn'
import { useFormIssues, type FormIssue } from '~/hooks/use-form-issues'
import { CATEGORY_TAX_CODE, type CategoryTaxCode } from '~/lib/contracts/enums'
import type { CategoryView } from '~/modules/catalog/shared'
import { cn } from '~/lib/cn'
import { qk } from '~/queries/keys'
import { useDualTaxState } from './use-dual-tax-state'

export interface CategoryManagerProps {
  tenantSlug: string
  categories: readonly CategoryView[]
  canManage: boolean
}

interface CategoryFormProps {
  tenantSlug: string
  categories: readonly CategoryView[]
  /** Null adds a category; otherwise the form edits that one. */
  editing: CategoryView | null
  /** Set when the form sits in a dialog: called on cancel and after saving. */
  onClose?: () => void
}

function CategoryForm({ tenantSlug, categories, editing, onClose }: CategoryFormProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()
  const idPrefix = useId()
  const [name, setName] = useState(editing?.name ?? '')
  const [parentId, setParentId] = useState<string>(editing?.parentId ?? '')
  const [taxCode, setTaxCode] = useState<string>(editing?.taxCode ?? '')
  const [formError, setFormError] = useState<string | null>(null)

  const { hasDualTaxOutlet } = useDualTaxState(tenantSlug)
  const roots = categories.filter((c) => c.parentId === null)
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
      queryClient.invalidateQueries({ queryKey: qk.categories(tenantSlug) })
      toast.show({ tone: 'success', message: t('admin.settings.saved') })
      if (onClose) {
        onClose()
        return
      }
      form.reset()
      setName('')
      setParentId('')
      setTaxCode('')
    },
    onError: (err) => setFormError(err.message),
  })

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!form.guard()) return
    saveMut.mutate()
  }

  return (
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
          {editing ? t('common.save') : t('admin.catalog.addCategory')}
        </Button>
      </div>
      {formError ? (
        <p role="alert" className="text-body text-danger-ink sm:col-span-2">
          {formError}
        </p>
      ) : null}
    </form>
  )
}

export function CategoryManager({ tenantSlug, categories, canManage }: CategoryManagerProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<CategoryView | null>(null)
  const [deleting, setDeleting] = useState<CategoryView | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const { hasDualTaxOutlet } = useDualTaxState(tenantSlug)
  const catMap = new Map(categories.map((c) => [c.id, c]))
  // Each parent is followed by its subcategories, which are indented under it.
  const ordered = [
    ...categories
      .filter((c) => c.parentId === null)
      .flatMap((root) => [root, ...categories.filter((c) => c.parentId === root.id)]),
    ...categories.filter((c) => c.parentId !== null && !catMap.has(c.parentId)),
  ]

  const deleteMut = useMutation({
    retry: 0,
    mutationFn: async (id: string) => deleteCategoryFn({ data: { id } }),
    onSuccess: (res) => {
      if (!res.ok) {
        setDeleteError(String(t(res.errorKey as never, (res.errorParams ?? {}) as never)))
        setDeleting(null)
        return
      }
      setDeleting(null)
      queryClient.invalidateQueries({ queryKey: qk.categories(tenantSlug) })
    },
    onError: (err) => {
      setDeleteError(err.message)
      setDeleting(null)
    },
  })

  return (
    <section className="flex flex-col gap-4">
      <h3 className="text-h3 font-semibold text-ink">{t('admin.catalog.categorySectionTitle')}</h3>
      {canManage ? <CategoryForm tenantSlug={tenantSlug} categories={categories} editing={null} /> : null}

      {deleteError ? (
        <p role="alert" className="text-body text-danger-ink">
          {deleteError}
        </p>
      ) : null}

      {categories.length === 0 ? <EmptyState title={t('admin.catalog.categoryEmpty')} className="p-4" /> : null}
      <ul className="divide-y divide-line rounded-sm border border-line bg-surface empty:hidden">
        {ordered.map((cat) => {
          const parent = cat.parentId ? catMap.get(cat.parentId) : null
          return (
            <li
              key={cat.id}
              className={cn('flex flex-wrap items-center justify-between gap-2 px-3 py-2', parent && 'pl-10')}
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className={cn('truncate text-body text-ink', parent ? 'font-normal' : 'font-semibold')}>
                  {cat.name}
                </span>
                {parent ? (
                  <span className="sr-only">{t('admin.catalog.subCategoryOf', { name: parent.name })}</span>
                ) : null}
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
                    onClick={() => setEditing(cat)}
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
        open={Boolean(editing)}
        onOpenChange={(open) => {
          if (!open) setEditing(null)
        }}
        title={t('admin.catalog.editCategoryTitle')}
        size="lg"
      >
        {editing ? (
          <CategoryForm
            key={editing.id}
            tenantSlug={tenantSlug}
            categories={categories}
            editing={editing}
            onClose={() => setEditing(null)}
          />
        ) : null}
      </Dialog>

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
