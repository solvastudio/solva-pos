import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DataTableCmp10 } from '~/components/admin/reports/DataTableCmp10'
import { Button, Checkbox, Chip, Field, Input, useToast, type DataTableColumn } from '~/components/ui'
import { listSuppliersFn } from '~/functions/inventory/stock-read.fn'
import { deleteSupplierFn, saveSupplierFn } from '~/functions/inventory/stock-write.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import type { SupplierView } from './stock-doc-types'
import { unwrapAction, useFormIssues, useStockErrorToast } from './stock-shared'

export interface SuppliersTabProps {
  canManage: boolean
}

export function SuppliersTab({ canManage }: SuppliersTabProps) {
  const { t } = useTranslation()
  const { slug } = useCurrentTenant()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const queryClient = useQueryClient()
  const listQuery = useQuery({
    queryKey: ['admin', slug, 'stock', 'suppliers', false],
    queryFn: () => listSuppliersFn({ data: {} }),
  })
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingSystem, setEditingSystem] = useState(false)
  const [name, setName] = useState('')
  const [contact, setContact] = useState('')
  const [isPkp, setIsPkp] = useState(false)

  const supplierForm = useFormIssues<'name'>(name.trim() === '' ? [{ field: 'name', focusId: 'sup-name' }] : [])
  const resetForm = () => {
    supplierForm.reset()
    setEditingId(null)
    setEditingSystem(false)
    setName('')
    setContact('')
    setIsPkp(false)
  }

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['admin', slug, 'stock', 'suppliers'] })

  const saveMut = useMutation({
    mutationFn: async () =>
      unwrapAction(
        await saveSupplierFn({
          data: {
            ...(editingId ? { id: editingId } : {}),
            name: name.trim(),
            contact: contact.trim() || null,
            isPkp: editingSystem ? false : isPkp,
          },
        }),
      ),
    onSuccess: async () => {
      resetForm()
      toast.show({ tone: 'success', message: t('admin.stock.supplierSaved') })
      await refresh()
    },
    onError: showStockError,
  })

  const deleteMut = useMutation({
    mutationFn: async (id: string) => unwrapAction(await deleteSupplierFn({ data: { id } })),
    onSuccess: async () => {
      toast.show({ tone: 'success', message: t('admin.stock.supplierDeleted') })
      await refresh()
    },
    onError: showStockError,
  })

  const actionsColumn: DataTableColumn<SupplierView> = {
    id: 'actions',
    header: '',
    cell: (r) => (
      <span className="inline-flex items-center gap-1">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setEditingId(r.id)
            setEditingSystem(r.isSystem)
            setName(r.name)
            setContact(r.contact ?? '')
            setIsPkp(r.isPkp)
          }}
        >
          {t('common.edit')}
        </Button>
        {r.isSystem ? null : (
          <Button variant="ghost" size="sm" onClick={() => deleteMut.mutate(r.id)}>
            {t('admin.stock.deleteAction')}
          </Button>
        )}
      </span>
    ),
  }

  const columns: readonly DataTableColumn<SupplierView>[] = [
    {
      id: 'name',
      header: t('admin.stock.colSupplierName'),
      cell: (r) => (
        <span className="inline-flex items-center gap-2">
          <span>{r.name}</span>
          {r.isSystem ? <Chip status="tag" label={t('admin.stock.supplierSystemChip')} size="sm" /> : null}
        </span>
      ),
    },
    { id: 'contact', header: t('admin.stock.colContact'), cell: (r) => r.contact ?? t('common.dash') },
    {
      id: 'pkp',
      header: t('admin.stock.colPkp'),
      cell: (r) => (r.isPkp ? <Chip status="tag" label={t('admin.stock.colPkp')} size="sm" /> : t('common.dash')),
    },
    ...(canManage ? [actionsColumn] : []),
  ]

  return (
    <div className="flex flex-col gap-6">
      {canManage ? (
      <section aria-labelledby="sup-form-title" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4">
        <h2 id="sup-form-title" className="text-h3 font-semibold text-ink">
          {editingId ? t('admin.stock.supplierEditTitle') : t('admin.stock.supplierFormTitle')}
        </h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-4 md:items-end">
          <Field
            label={t('admin.stock.colSupplierName')}
            htmlFor="sup-name"
            error={supplierForm.has('name') ? t('validation.fieldRequired', { field: t('admin.stock.colSupplierName') }) : undefined}
          >
            <Input id="sup-name" invalid={supplierForm.has('name')} controlSize="md" className="w-full" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label={t('admin.stock.colContact')} htmlFor="sup-contact">
            <Input id="sup-contact" controlSize="md" className="w-full" maxLength={200} value={contact} onChange={(e) => setContact(e.target.value)} />
          </Field>
          <div className="flex flex-col gap-1">
            <Checkbox
              id="sup-pkp"
              label={t('admin.stock.supplierIsPkp')}
              checked={editingSystem ? false : isPkp}
              disabled={editingSystem}
              onCheckedChange={setIsPkp}
            />
            <p className="text-caption text-ink-soft">
              {editingSystem ? t('admin.stock.supplierSystemNotPkp') : t('admin.stock.supplierIsPkpHelp')}
            </p>
          </div>
          <div className="flex items-end gap-2">
            <Button variant="primary" size="md" loading={saveMut.isPending} onClick={() => supplierForm.guard() && saveMut.mutate()}>
              {editingId ? t('common.save') : t('admin.stock.addSupplierAction')}
            </Button>
            {editingId ? (
              <Button variant="ghost" size="md" onClick={resetForm}>
                {t('common.cancel')}
              </Button>
            ) : null}
          </div>
        </div>
      </section>
      ) : null}
      <DataTableCmp10
        caption={t('admin.stock.supplierListCaption')}
        columns={columns}
        rows={listQuery.data ?? []}
        getRowKey={(r) => r.id}
        emptyTitle={t('admin.stock.emptyTitle')}
      />
    </div>
  )
}
