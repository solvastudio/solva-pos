import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, DateInput, Field, Input, Select } from '~/components/ui'
import {
  defaultStockDocFilter,
  stockDocStatusLabel,
  useOutletOptions,
  type StockDocFilterState,
} from './stock-shared'

export interface StockDocFiltersProps {
  idPrefix: string
  value: StockDocFilterState
  onChange: (next: StockDocFilterState) => void
  statuses: readonly string[]
  showSupplier: boolean
  suppliers?: ReadonlyArray<{ id: string; name: string }>
}

export function StockDocFilters({
  idPrefix,
  value,
  onChange,
  statuses,
  showSupplier,
  suppliers = [],
}: StockDocFiltersProps) {
  const { t } = useTranslation()
  const translate = t as (k: string) => string
  const outlets = useOutletOptions()
  const [searchText, setSearchText] = useState(value.q)

  useEffect(() => {
    if (searchText === value.q) return
    const handle = setTimeout(() => onChange({ ...value, q: searchText, page: 1 }), 300)
    return () => clearTimeout(handle)
  }, [searchText, value, onChange])

  useEffect(() => {
    setSearchText(value.q)
  }, [value.q])

  return (
    <div className="flex flex-wrap items-end gap-3 rounded-control border border-line bg-surface-subtle/50 p-3">
      <Field label={t('common.search')} htmlFor={`${idPrefix}-q`} className="min-w-56 flex-1">
        <Input
          id={`${idPrefix}-q`}
          controlSize="md"
          type="search"
          value={searchText}
          placeholder={t('admin.stock.filter.search')}
          aria-label={t('admin.stock.filter.search')}
          onChange={(e) => setSearchText(e.target.value)}
        />
      </Field>
      <Field label={t('admin.stock.filter.status')} htmlFor={`${idPrefix}-status`} className="min-w-36">
        <Select
          id={`${idPrefix}-status`}
          size="md"
          value={value.status}
          onValueChange={(status) => onChange({ ...value, status, page: 1 })}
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
          value={value.outletId}
          onValueChange={(outletId) => onChange({ ...value, outletId, page: 1 })}
          options={[
            { value: '', label: t('admin.stock.allOutlets') },
            ...outlets.map((o) => ({ value: o.id, label: o.name || o.code })),
          ]}
        />
      </Field>
      {showSupplier ? (
        <Field label={t('admin.stock.filter.supplier')} htmlFor={`${idPrefix}-supplier`} className="min-w-44">
          <Select
            id={`${idPrefix}-supplier`}
            size="md"
            value={value.supplierId}
            onValueChange={(supplierId) => onChange({ ...value, supplierId, page: 1 })}
            options={[
              { value: '', label: t('admin.stock.filter.allSuppliers') },
              ...suppliers.map((s) => ({ value: s.id, label: s.name })),
            ]}
          />
        </Field>
      ) : null}
      <Field label={t('admin.stock.filter.dateFrom')} htmlFor={`${idPrefix}-from`} className="w-44">
        <DateInput
          id={`${idPrefix}-from`}
          value={value.dateFrom}
          onChange={(dateFrom) => onChange({ ...value, dateFrom, page: 1 })}
        />
      </Field>
      <Field label={t('admin.stock.filter.dateTo')} htmlFor={`${idPrefix}-to`} className="w-44">
        <DateInput
          id={`${idPrefix}-to`}
          value={value.dateTo}
          onChange={(dateTo) => onChange({ ...value, dateTo, page: 1 })}
        />
      </Field>
      <Button
        variant="link"
        size="md"
        onClick={() => {
          setSearchText('')
          onChange(defaultStockDocFilter())
        }}
      >
        {t('admin.stock.filter.reset')}
      </Button>
    </div>
  )
}
