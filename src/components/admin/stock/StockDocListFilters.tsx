import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { outletOptionLabel } from '~/components/admin/outlet-option-label'
import { Button, DateInput, Field, Input, Select } from '~/components/ui'
import { useReportRangeDraft } from '~/hooks/use-report-range-draft'
import { useTranslate } from '~/hooks/use-translate'
import type { StockDocListSearch, StockDocSearchPatch, StockDocStatus } from '~/lib/filters/stock-docs'
import { stockDocStatusLabel, useOutletOptions } from './stock-shared'

export interface StockDocListFiltersProps {
  idPrefix: string
  /** The filters currently applied (from the URL). */
  search: Pick<StockDocListSearch, 'q' | 'status' | 'supplierId' | 'from' | 'to'>
  /** Local outlet filter; it is not part of the URL. */
  outletId: string
  onOutletChange: (outletId: string) => void
  onSearchChange: (patch: StockDocSearchPatch) => void
  statuses: readonly string[]
  /** Omit to hide the supplier filter. */
  suppliers?: ReadonlyArray<{ id: string; name: string }>
}

/**
 * Filters of a stock document list. Selects apply at once; the search box and the two dates apply on
 * Enter or the Apply button. Dates are optional: both empty means the server default.
 */
export function StockDocListFilters({
  idPrefix,
  search,
  outletId,
  onOutletChange,
  onSearchChange,
  statuses,
  suppliers,
}: StockDocListFiltersProps) {
  const { t } = useTranslation()
  const translate = useTranslate()
  const outlets = useOutletOptions()

  const [qDraft, setQDraft] = useState(search.q ?? '')
  const [prevQ, setPrevQ] = useState(search.q)
  // Follow the URL when `?q=` changes from outside (browser Back, reset).
  if (search.q !== prevQ) {
    setPrevQ(search.q)
    setQDraft(search.q ?? '')
  }

  const range = useReportRangeDraft({
    from: search.from,
    to: search.to,
    onApply: (r) => onSearchChange({ q: qDraft.trim() || undefined, from: r.from, to: r.to }),
  })

  const fromId = `${idPrefix}-from`
  const toId = `${idPrefix}-to`
  // Move focus to the first date box with a problem (DESIGN CMP-28).
  useEffect(() => {
    const target = range.errors.from ? fromId : range.errors.to ? toId : null
    if (target) document.getElementById(target)?.focus()
  }, [range.errors, fromId, toId])

  const bothEmpty = range.fromDraft === '' && range.toDraft === ''
  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    range.submit()
  }

  return (
    <form
      onSubmit={onSubmit}
      // Top-aligned so a hint or error under one field does not lift its input above the others.
      className="flex flex-wrap items-start gap-3 rounded-control border border-line bg-surface-subtle/50 p-3"
    >
      <Field label={t('common.search')} htmlFor={`${idPrefix}-q`} className="min-w-56 flex-1">
        <Input
          id={`${idPrefix}-q`}
          controlSize="md"
          type="search"
          value={qDraft}
          placeholder={t('admin.stock.filter.search')}
          aria-label={t('admin.stock.filter.search')}
          onChange={(e) => setQDraft(e.target.value)}
        />
      </Field>
      <Field label={t('admin.stock.filter.status')} htmlFor={`${idPrefix}-status`} className="min-w-36">
        <Select
          id={`${idPrefix}-status`}
          size="md"
          value={search.status ?? ''}
          onValueChange={(status) =>
            onSearchChange({ status: status === '' ? undefined : (status as StockDocStatus) })
          }
          options={[
            { value: '', label: t('admin.stock.filter.allStatuses') },
            ...statuses.map((s) => ({ value: s, label: stockDocStatusLabel(translate, s) })),
          ]}
        />
      </Field>
      <Field label={t('admin.stock.colOutlet')} htmlFor={`${idPrefix}-outlet`} className="min-w-40">
        <Select
          id={`${idPrefix}-outlet`}
          size="md"
          value={outletId}
          onValueChange={onOutletChange}
          options={[
            { value: '', label: t('admin.stock.allOutlets') },
            ...outlets.map((o) => ({
              value: o.id,
              label: outletOptionLabel(t, o.name || o.code, o.isActive),
            })),
          ]}
        />
      </Field>
      {suppliers ? (
        <Field label={t('admin.stock.filter.supplier')} htmlFor={`${idPrefix}-supplier`} className="min-w-44">
          <Select
            id={`${idPrefix}-supplier`}
            size="md"
            value={search.supplierId ?? ''}
            onValueChange={(supplierId) => onSearchChange({ supplierId: supplierId === '' ? undefined : supplierId })}
            options={[
              { value: '', label: t('admin.stock.filter.allSuppliers') },
              ...suppliers.map((s) => ({ value: s.id, label: s.name })),
            ]}
          />
        </Field>
      ) : null}
      {/* One wrapper so the two ends of the range move to the next line together. */}
      <div className="flex flex-wrap items-start gap-3">
        <Field
          label={t('admin.stock.filter.dateFrom')}
          htmlFor={fromId}
          className="w-44"
          hint={bothEmpty ? t('admin.stock.filter.rangeDefaultHint') : undefined}
          error={range.errors.from ? translate(range.errors.from) : undefined}
        >
          <DateInput id={fromId} value={range.fromDraft} onChange={range.setFromDraft} />
        </Field>
        <Field
          label={t('admin.stock.filter.dateTo')}
          htmlFor={toId}
          className="w-44"
          error={range.errors.to ? translate(range.errors.to) : undefined}
        >
          <DateInput id={toId} value={range.toDraft} onChange={range.setToDraft} />
        </Field>
      </div>
      {/* The top margin equals the field label height, so the buttons line up with the inputs. */}
      <div className="mt-6.5 flex gap-3">
        <Button type="submit" variant="primary" size="md">
          {t('admin.stock.filter.apply')}
        </Button>
        <Button
          type="button"
          variant="link"
          size="md"
          onClick={() => {
            setQDraft('')
            onOutletChange('')
            onSearchChange({ q: undefined, status: undefined, supplierId: undefined, from: undefined, to: undefined })
          }}
        >
          {t('admin.stock.filter.reset')}
        </Button>
      </div>
    </form>
  )
}
