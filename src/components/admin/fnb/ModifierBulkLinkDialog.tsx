import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BusyRegion } from '~/components/admin/BusyRegion'
import { useKeepPreviousQuery } from '~/hooks/use-keep-previous-query'
import { useTranslate } from '~/hooks/use-translate'
import { Button, Checkbox, Dialog, Field, FieldError, Input, Select, useToast } from '~/components/ui'
import { bulkLinkModifierGroupFn } from '~/functions/catalog/modifier.fn'
import { BULK_LINK_PRODUCT_LIMIT } from '~/lib/contracts'
import { categoriesQueryOptions, productsListQueryOptions } from '~/queries/catalog.queries'
import { qk } from '~/queries/keys'

export interface ModifierBulkLinkDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  tenantSlug: string
  productId: string
  groupId: string
  groupName: string
}

/** Links one global modifier group to many MENU_FNB products or a whole category in one master transaction (BR-FNB-017). */
export function ModifierBulkLinkDialog({
  open,
  onOpenChange,
  tenantSlug,
  productId,
  groupId,
  groupName,
}: ModifierBulkLinkDialogProps) {
  const { t } = useTranslation()
  const translate = useTranslate()
  const toast = useToast()
  const queryClient = useQueryClient()

  const [search, setSearch] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [noneSelectedError, setNoneSelectedError] = useState(false)

  const reset = useEffectEvent(() => {
    setSearch('')
    setCategoryId('')
    setPage(1)
    setSelected(new Set())
    setErrorMsg(null)
    setNoneSelectedError(false)
  })
  useEffect(() => {
    if (open) reset()
  }, [open])

  const { data: categories = [] } = useQuery({
    ...categoriesQueryOptions(tenantSlug),
    enabled: open,
  })
  const categoryOptions = useMemo(() => {
    const byId = new Map(categories.map((c) => [c.id, c]))
    return [
      { value: 'ALL', label: t('admin.modifier.bulkCategoryAll') },
      ...categories.map((c) => {
        const parent = c.parentId ? byId.get(c.parentId) : undefined
        return { value: c.id, label: parent ? `${parent.name} > ${c.name}` : c.name }
      }),
    ]
  }, [categories, t])

  const { query: list, busy } = useKeepPreviousQuery({
    ...productsListQueryOptions(tenantSlug, {
      type: 'MENU_FNB',
      search: search.trim() || undefined,
      categoryId: categoryId || undefined,
      page,
      pageSize: 50,
      sort: 'name',
    }),
    enabled: open,
  })
  const tooMany = selected.size > BULK_LINK_PRODUCT_LIMIT
  const items = list.data?.items ?? []
  const total = list.data?.total ?? 0
  const hasPrev = page > 1
  const hasNext = page * 50 < total

  const mut = useMutation({
    retry: 0,
    mutationFn: (payload: { productIds?: string[]; categoryId?: string }) =>
      bulkLinkModifierGroupFn({
        data: { modifierGroupId: groupId, ...payload },
      }),
    onSuccess: (res) => {
      if (!res.ok) {
        setErrorMsg(translate(res.errorKey, res.errorParams))
        return
      }
      queryClient.invalidateQueries({ queryKey: qk.productModifierGroups(tenantSlug, productId) })
      queryClient.invalidateQueries({ queryKey: qk.modifierGroups(tenantSlug) })
      queryClient.invalidateQueries({ queryKey: qk.productDetail(tenantSlug, productId) })
      toast.show({
        tone: 'success',
        message: t('admin.modifier.bulkDone', { linked: res.data.linked, skipped: res.data.skipped }),
      })
      onOpenChange(false)
    },
    onError: (err) => setErrorMsg(err.message),
  })

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('admin.modifier.bulkTitle', { name: groupName })}
      description={t('admin.modifier.bulkHint')}
      size="md"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          {categoryId !== '' ? (
            <Button
              type="button"
              variant="secondary"
              loading={mut.isPending}
              onClick={() => {
                setErrorMsg(null)
                mut.mutate({ categoryId })
              }}
            >
              {t('admin.modifier.bulkLinkCategory')}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="primary"
            loading={mut.isPending}
            onClick={() => {
              setErrorMsg(null)
              if (selected.size === 0) {
                setNoneSelectedError(true)
                return
              }
              setNoneSelectedError(false)
              if (tooMany) return
              mut.mutate({ productIds: [...selected] })
            }}
          >
            {t('admin.modifier.bulkLinkSelected', { count: selected.size })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('admin.modifier.bulkSearchLabel')} htmlFor="mod-bulk-search">
            <Input
              id="mod-bulk-search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setPage(1)
              }}
            />
          </Field>
          <Field label={t('admin.modifier.bulkCategoryLabel')} htmlFor="mod-bulk-category">
            <Select
              id="mod-bulk-category"
              size="md"
              value={categoryId || 'ALL'}
              onValueChange={(v) => {
                setCategoryId(v === 'ALL' ? '' : v)
                setPage(1)
              }}
              options={categoryOptions}
            />
          </Field>
        </div>

        {errorMsg ? (
          <p role="alert" className="text-body-sm text-danger-ink">
            {errorMsg}
          </p>
        ) : null}

        <BusyRegion busy={busy}>
          <div className="max-h-64 overflow-y-auto rounded-sm border border-line p-2">
            {list.isPending ? null : items.length === 0 ? (
              <p className="p-2 text-body-sm text-ink-soft">{t('admin.modifier.bulkEmpty')}</p>
            ) : (
              <div className="flex flex-col gap-1">
                {items.map((item) => (
                  <Checkbox
                    key={item.id}
                    label={`${item.name} (${item.code})`}
                    checked={selected.has(item.id)}
                    onCheckedChange={(checked) => {
                      setNoneSelectedError(false)
                      setSelected((prev) => {
                        const next = new Set(prev)
                        if (checked) next.add(item.id)
                        else next.delete(item.id)
                        return next
                      })
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        </BusyRegion>

        {noneSelectedError ? <FieldError>{t('admin.modifier.bulkNoneSelected')}</FieldError> : null}
        {tooMany ? (
          <FieldError>{translate('admin.modifier.bulkTooMany', { max: BULK_LINK_PRODUCT_LIMIT })}</FieldError>
        ) : null}

        {hasPrev || hasNext ? (
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!hasPrev}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              {t('common.previous')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!hasNext}
              onClick={() => setPage((p) => p + 1)}
            >
              {t('common.next')}
            </Button>
          </div>
        ) : null}
      </div>
    </Dialog>
  )
}
