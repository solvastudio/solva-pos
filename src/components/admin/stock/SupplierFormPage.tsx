import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DirtyBlocker } from '~/components/admin/DirtyBlocker'
import { Button, Checkbox, Field, Input, useToast } from '~/components/ui'
import { saveSupplierFn } from '~/functions/inventory/stock-write.fn'
import { useDirtyTracker } from '~/hooks/use-dirty-tracker'
import { stockDocListPath } from '~/lib/admin-nav/stock-docs'
import { StockDocPageHeader } from './StockDocPageHeader'
import type { SupplierView } from './stock-doc-types'
import { useStockBackTarget } from './stock-doc-route'
import { unwrapAction, useFormIssues, useStockErrorToast, useStockInvalidate } from './stock-shared'
import { useStockDocNavigate } from './use-stock-doc-navigate'

export interface SupplierFormPageProps {
  /** The supplier to change; omit for a new one. */
  supplier?: SupplierView
  back: string | undefined
}

const LIST = stockDocListPath('suppliers')

export function SupplierFormPage({ supplier, back }: SupplierFormPageProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const goTo = useStockDocNavigate()
  const backTarget = useStockBackTarget(back, LIST)
  const isSystem = supplier?.isSystem ?? false

  const [name, setName] = useState(supplier?.name ?? '')
  const [contact, setContact] = useState(supplier?.contact ?? '')
  const [isPkp, setIsPkp] = useState(supplier?.isPkp ?? false)
  const { dirty, markSaved, touchProps } = useDirtyTracker({ name, contact, isPkp })

  const form = useFormIssues<'name'>(name.trim() === '' ? [{ field: 'name', focusId: 'sup-name' }] : [])

  const saveMut = useMutation({
    mutationFn: async () =>
      unwrapAction(
        await saveSupplierFn({
          data: {
            ...(supplier ? { id: supplier.id } : {}),
            name: name.trim(),
            contact: contact.trim() || null,
            // The system supplier is never VAT-registered.
            isPkp: isSystem ? false : isPkp,
          },
        }),
      ),
    onSuccess: async () => {
      markSaved()
      toast.show({ tone: 'success', message: t('admin.stock.supplierSaved') })
      await invalidate()
      void goTo(backTarget.path, { replace: true, ignoreBlocker: true, search: backTarget.search })
    },
    onError: showStockError,
  })

  return (
    <div className="flex flex-col gap-4">
      <StockDocPageHeader
        title={supplier ? t('admin.stock.supplierEditTitle') : t('admin.stock.supplierFormTitle')}
        back={back}
        fallback={LIST}
      />
      <section
        aria-label={supplier ? t('admin.stock.supplierEditTitle') : t('admin.stock.supplierFormTitle')}
        className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4"
        {...touchProps}
      >
        <DirtyBlocker dirty={dirty} />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-4 md:items-end">
          <Field
            label={t('admin.stock.colSupplierName')}
            htmlFor="sup-name"
            error={form.has('name') ? t('validation.fieldRequired', { field: t('admin.stock.colSupplierName') }) : undefined}
          >
            <Input
              id="sup-name"
              invalid={form.has('name')}
              controlSize="md"
              className="w-full"
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label={t('admin.stock.colContact')} htmlFor="sup-contact">
            <Input
              id="sup-contact"
              controlSize="md"
              className="w-full"
              maxLength={200}
              value={contact}
              onChange={(e) => setContact(e.target.value)}
            />
          </Field>
          <div className="flex flex-col gap-1">
            <Checkbox
              id="sup-pkp"
              label={t('admin.stock.supplierIsPkp')}
              checked={isSystem ? false : isPkp}
              disabled={isSystem}
              onCheckedChange={setIsPkp}
            />
            <p className="text-caption text-ink-soft">
              {isSystem ? t('admin.stock.supplierSystemNotPkp') : t('admin.stock.supplierIsPkpHelp')}
            </p>
          </div>
          <div className="flex items-end gap-2">
            <Button
              variant="primary"
              size="md"
              loading={saveMut.isPending}
              onClick={() => form.guard() && saveMut.mutate()}
            >
              {supplier ? t('common.save') : t('admin.stock.addSupplierAction')}
            </Button>
            <Button variant="ghost" size="md" onClick={() => void goTo(backTarget.path, { search: backTarget.search })}>
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      </section>
    </div>
  )
}
