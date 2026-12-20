import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SkuPickButton } from '~/components/admin/SkuPickButton'
import { SkuPickerDialog } from '~/components/admin/SkuPickerDialog'
import { Button, Dialog, Field, QTY_INPUT_INVALID, QtyInput } from '~/components/ui'
import { searchStockSkusFn } from '~/functions/inventory/stock-read.fn'
import { previewMenuWasteFn } from '~/functions/inventory/stock-write.fn'
import { useCurrentTenant } from '~/hooks/use-current-tenant'
import { useTranslate } from '~/hooks/use-translate'
import type { SkuPickerOption } from '~/modules/catalog/shared'
import { stockSkuSearchKey } from '~/queries/stock.queries'
import type { MenuWasteLineView } from './stock-doc-types'
import { useFormIssues, useStockErrorToast, type FormIssue } from './stock-shared'

export interface AdjWasteDialogProps {
  onClose: () => void
  /** Display label of a SKU already known to the form. */
  labelOf: (skuId: string) => string
  onMenuPicked: (picked: SkuPickerOption[]) => void
  onAdd: (menuSkuId: string, portions: string, lines: MenuWasteLineView[]) => void
}

/** "Discard menu item": adds the ingredients of N portions to an adjustment. Mount it only while open. */
export function AdjWasteDialog({ onClose, labelOf, onMenuPicked, onAdd }: AdjWasteDialogProps) {
  const { t } = useTranslation()
  const translate = useTranslate()
  const showStockError = useStockErrorToast()
  const { slug } = useCurrentTenant()
  const [menuSkuId, setMenuSkuId] = useState('')
  const [portions, setPortions] = useState('1')
  const [error, setError] = useState<string | null>(null)
  const [pickOpen, setPickOpen] = useState(false)

  const addMut = useMutation({
    mutationFn: async () => previewMenuWasteFn({ data: { menuSkuId, portions: portions.trim() } }),
    onSuccess: (res) => {
      if (!res.ok) {
        setError(translate(res.errorKey, res.errorParams))
        return
      }
      onAdd(menuSkuId, portions.trim(), res.data)
      onClose()
    },
    onError: showStockError,
  })

  const issues: FormIssue<'menu' | 'portions'>[] = []
  if (!menuSkuId) issues.push({ field: 'menu', focusId: 'adj-waste-menu' })
  if (!portions.trim() || portions === QTY_INPUT_INVALID) {
    issues.push({ field: 'portions', focusId: 'adj-waste-portions' })
  }
  const form = useFormIssues(issues)

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => !open && onClose()}
        title={t('admin.stock.adj.wasteTitle')}
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="md" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              size="md"
              loading={addMut.isPending}
              onClick={() => form.guard() && addMut.mutate()}
            >
              {t('admin.stock.adj.wasteAdd')}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          <Field
            label={t('admin.stock.adj.wasteMenuLabel')}
            htmlFor="adj-waste-menu"
            error={form.has('menu') ? t('validation.selectRequired', { field: t('admin.stock.adj.wasteMenuLabel') }) : undefined}
          >
            <SkuPickButton
              id="adj-waste-menu"
              ariaLabel={t('admin.stock.adj.wasteMenuLabel')}
              label={menuSkuId ? labelOf(menuSkuId) : null}
              placeholder={t('admin.skuPicker.pickMenu')}
              invalid={form.has('menu')}
              onClick={() => setPickOpen(true)}
            />
          </Field>
          <Field
            label={t('admin.stock.adj.wastePortions')}
            htmlFor="adj-waste-portions"
            error={
              form.has('portions') && portions !== QTY_INPUT_INVALID
                ? t('validation.fieldRequired', { field: t('admin.stock.adj.wastePortions') })
                : undefined
            }
          >
            <QtyInput id="adj-waste-portions" invalid={form.has('portions')} value={portions} onChange={setPortions} />
          </Field>
          {error ? (
            <p role="alert" className="text-body-sm text-danger-ink">
              {error}
            </p>
          ) : null}
        </div>
      </Dialog>

      <SkuPickerDialog
        open={pickOpen}
        onOpenChange={setPickOpen}
        title={t('admin.skuPicker.titleMenu')}
        mode="single"
        queryKey={stockSkuSearchKey(slug, 'MENU')}
        fetchPage={({ search, offset }) => searchStockSkusFn({ data: { kind: 'MENU', search, offset } })}
        onConfirm={(picked) => {
          const menu = picked[0]
          if (!menu) return
          onMenuPicked(picked)
          setMenuSkuId(menu.skuId)
        }}
      />
    </>
  )
}
