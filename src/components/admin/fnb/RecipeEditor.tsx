import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import { useTranslate } from '~/hooks/use-translate'
import { useReportDirty } from '~/hooks/use-report-dirty'
import {
  Button,
  Card,
  Chip,
  Dialog,
  EmptyState,
  Field,
  Package,
  Plus,
  QTY_INPUT_INVALID,
  QtyInput,
  Select,
  Trash2,
  TriangleAlert,
  useToast,
} from '~/components/ui'
import { SkuPickerDialog } from '~/components/admin/SkuPickerDialog'
import { clearRecipesFn, saveRecipeFn, searchIngredientOptionsFn } from '~/functions/catalog/recipe.fn'
import { formatMoney, toMoney } from '~/lib/kernel'
import type { AdminProductDetail, SkuPickerOption } from '~/modules/catalog/shared'
import { recipeForSkuQueryOptions } from '~/queries/catalog.queries'
import { qk } from '~/queries/keys'
import { SkuModifierOverrides } from './SkuModifierOverrides'
import { isRecipeDraftDirty } from './recipe-draft'

interface DraftRecipeRow {
  ingredientSkuId: string
  qty: string
}

/** What a recipe row needs to show about its ingredient. */
interface IngredientMeta {
  skuCode: string
  productName: string
  variantLabel: string | null
  trackStock: boolean
  uomCode: string
}

export interface RecipeEditorProps {
  tenantSlug: string
  detail: AdminProductDetail
  canEdit: boolean
  mode?: 'edit' | 'readOnly' | 'dormant'
  onDirtyChange?: (dirty: boolean) => void
}

export function RecipeEditor({
  tenantSlug,
  detail,
  canEdit,
  mode = 'edit',
  onDirtyChange,
}: RecipeEditorProps) {
  const { t } = useTranslation()
  const translate = useTranslate()
  const { locale } = useLang()
  const toast = useToast()
  const queryClient = useQueryClient()
  const effectiveCanEdit = mode === 'edit' && canEdit
  const [confirmDeleteDormant, setConfirmDeleteDormant] = useState(false)

  const activeSkus = useMemo(() => detail.skus, [detail.skus])
  const [selectedSkuId, setSelectedSkuId] = useState(activeSkus[0]?.id ?? '')

  useEffect(() => {
    if (activeSkus.length > 0 && !activeSkus.some((s) => s.id === selectedSkuId)) {
      setSelectedSkuId(activeSkus[0]!.id)
    }
  }, [activeSkus, selectedSkuId])

  const { data: recipe } = useQuery({
    ...recipeForSkuQueryOptions(tenantSlug, selectedSkuId),
    enabled: Boolean(selectedSkuId),
  })

  const [rows, setRows] = useState<DraftRecipeRow[]>([])
  const [pickerOpen, setPickerOpen] = useState(false)
  // Display data of ingredients picked in this session (saved ones come from the recipe itself).
  const [pickedMeta, setPickedMeta] = useState<Map<string, SkuPickerOption>>(() => new Map())
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  useEffect(() => {
    if (recipe) {
      setRows(recipe.items.map((i) => ({ ingredientSkuId: i.ingredientSkuId, qty: i.qty })))
      setErrorMsg(null)
    }
  }, [recipe])

  useReportDirty(
    effectiveCanEdit &&
      isRecipeDraftDirty(
        rows,
        recipe?.items.map((i) => ({ ingredientSkuId: i.ingredientSkuId, qty: i.qty })),
      ),
    onDirtyChange,
  )

  const optionBySkuId = useMemo(() => {
    const map = new Map<string, IngredientMeta>()
    for (const item of recipe?.items ?? []) {
      map.set(item.ingredientSkuId, {
        skuCode: item.ingredientSkuCode,
        productName: item.ingredientProductName,
        variantLabel: item.ingredientVariantLabel,
        trackStock: item.ingredientTrackStock,
        uomCode: item.uomCode,
      })
    }
    for (const picked of pickedMeta.values()) {
      map.set(picked.skuId, {
        skuCode: picked.skuCode,
        productName: picked.productName,
        variantLabel: picked.variantLabel,
        trackStock: picked.trackStock,
        uomCode: picked.baseUomCode,
      })
    }
    return map
  }, [recipe, pickedMeta])

  const usedSkuIds = useMemo(() => new Set(rows.map((r) => r.ingredientSkuId)), [rows])

  function addPicked(picked: SkuPickerOption[]) {
    setPickedMeta((prev) => {
      const next = new Map(prev)
      for (const p of picked) next.set(p.skuId, p)
      return next
    })
    setRows((prev) => {
      const used = new Set(prev.map((r) => r.ingredientSkuId))
      return [
        ...prev,
        ...picked.filter((p) => !used.has(p.skuId)).map((p) => ({ ingredientSkuId: p.skuId, qty: '1' })),
      ]
    })
  }

  const hasUntrackedIngredient = rows.some(
    (r) => optionBySkuId.get(r.ingredientSkuId)?.trackStock === false,
  )

  const savedRowBySkuId = useMemo(
    () => new Map((recipe?.items ?? []).map((i) => [i.ingredientSkuId, i])),
    [recipe],
  )

  const saveMut = useMutation({
    retry: 0,
    mutationFn: () =>
      saveRecipeFn({
        data: {
          menuSkuId: selectedSkuId,
          items: rows.map((r) => ({
            ingredientSkuId: r.ingredientSkuId,
            qty: r.qty.trim(),
          })),
        },
      }),
    onSuccess: (res) => {
      if (!res.ok) {
        setErrorMsg(translate(res.errorKey, res.errorParams))
        return
      }
      setErrorMsg(null)
      queryClient.invalidateQueries({ queryKey: qk.recipeForSku(tenantSlug, selectedSkuId) })
      queryClient.invalidateQueries({ queryKey: qk.productDetail(tenantSlug, detail.product.id) })
      toast.show({ tone: 'success', message: t('admin.recipe.saved') })
    },
    onError: (err) => setErrorMsg(err.message),
  })

  const deleteDormantMut = useMutation({
    retry: 0,
    mutationFn: () => clearRecipesFn({ data: { menuSkuIds: activeSkus.map((s) => s.id) } }),
    onSuccess: (res) => {
      if (!res.ok) {
        setErrorMsg(translate(res.errorKey, res.errorParams))
        setConfirmDeleteDormant(false)
        return
      }
      setErrorMsg(null)
      setConfirmDeleteDormant(false)
      for (const s of activeSkus) {
        queryClient.invalidateQueries({ queryKey: qk.recipeForSku(tenantSlug, s.id) })
      }
      queryClient.invalidateQueries({ queryKey: qk.productDetail(tenantSlug, detail.product.id) })
      toast.show({ tone: 'success', message: t('admin.recipe.saved') })
    },
    onError: (err) => {
      setErrorMsg(err.message)
      setConfirmDeleteDormant(false)
    },
  })

  if (!selectedSkuId) {
    return null
  }

  const costVisible = recipe?.costVisible ?? false
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-h3 font-semibold text-ink">{t('admin.recipe.title')}</h2>
          <p className="text-body text-ink-soft">{t('admin.recipe.subtitle')}</p>
        </div>
        {activeSkus.length > 1 ? (
          <div className="w-64">
            <Field label={t('admin.recipe.menuSkuLabel')} htmlFor="recipe-menu-sku">
              <Select
                id="recipe-menu-sku"
                size="md"
                ariaLabel={t('admin.recipe.menuSkuLabel')}
                value={selectedSkuId}
                onValueChange={setSelectedSkuId}
                options={activeSkus.map((s) => ({
                  value: s.id,
                  label: s.skuCode,
                }))}
              />
            </Field>
          </div>
        ) : null}
      </div>

      {mode === 'dormant' ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-control border border-info-line bg-info-soft p-3 text-body-sm text-info-ink"
        >
          <span>{t('admin.recipe.dormantBanner')}</span>
        </div>
      ) : null}

      {errorMsg ? (
        <p role="alert" className="text-body text-danger-ink">
          {errorMsg}
        </p>
      ) : null}

      {hasUntrackedIngredient ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-sm border border-warning-line bg-warning-soft p-3 text-body-sm text-warning-ink"
        >
          <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
          <span>{t('admin.recipe.notTrackedWarning')}</span>
        </div>
      ) : null}

      {effectiveCanEdit ? (
        <div>
          <Button type="button" variant="secondary" onClick={() => setPickerOpen(true)}>
            <Plus className="size-4" aria-hidden="true" />
            <span>{t('admin.recipe.addIngredient')}</span>
          </Button>
        </div>
      ) : null}

      {rows.length === 0 ? (
        <EmptyState
          icon={<Package className="size-6" aria-hidden="true" />}
          title={t('admin.recipe.emptyTitle')}
          description={t('admin.recipe.emptyDesc')}
        />
      ) : (
        <Card className="divide-y divide-line p-0">
          {rows.map((row, idx) => {
            const meta = optionBySkuId.get(row.ingredientSkuId)
            const savedLine = savedRowBySkuId.get(row.ingredientSkuId)
            return (
              <div
                key={row.ingredientSkuId}
                className="grid grid-cols-1 gap-3 px-4 py-3 md:grid-cols-12 md:items-center"
              >
                <div className="md:col-span-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-body font-medium text-ink">
                      {meta?.productName ?? row.ingredientSkuId}
                      {meta?.variantLabel ? ` — ${meta.variantLabel}` : ''}
                    </span>
                    <span className="font-mono text-caption text-ink-soft">
                      {meta?.skuCode ?? ''}
                    </span>
                    {meta && !meta.trackStock ? (
                      <Chip status="inactive" label={t('admin.recipe.notTrackedBadge')} />
                    ) : null}
                  </div>
                </div>
                <div className="md:col-span-3">
                  <QtyInput
                    ariaLabel={`${t('admin.recipe.qtyLabel')} ${meta?.productName ?? ''}`}
                    value={row.qty}
                    disabled={!effectiveCanEdit}
                    onChange={(next) =>
                      setRows((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, qty: next } : item)),
                      )
                    }
                  />
                </div>
                <div className="text-body text-ink-soft md:col-span-1">
                  {meta?.uomCode ?? '—'}
                </div>
                {costVisible ? (
                  <div className="text-right font-mono text-body-sm text-ink-soft md:col-span-2">
                    {savedLine && savedLine.estimatedLineCost !== null
                      ? formatMoney(toMoney(savedLine.estimatedLineCost), locale)
                      : '—'}
                  </div>
                ) : null}
                <div className="flex justify-end md:col-span-1">
                  {effectiveCanEdit ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={t('admin.recipe.removeRow')}
                      onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                    </Button>
                  ) : null}
                </div>
              </div>
            )
          })}
        </Card>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-4">
        <div className="text-body text-ink-soft">
          {costVisible && recipe && recipe.estimatedTotalCost !== null ? (
            <span className="inline-flex items-center gap-1.5">
              <span>{t('admin.recipe.estTotalCostLabel')}</span>
              <strong className="font-mono text-ink">
                {formatMoney(toMoney(recipe.estimatedTotalCost), locale)}
              </strong>
            </span>
          ) : costVisible && recipe && recipe.items.length > 0 ? (
            <span>{t('admin.recipe.estCostIncomplete')}</span>
          ) : null}
        </div>
        {effectiveCanEdit ? (
          <Button
            type="button"
            disabled={rows.some((r) => r.qty === QTY_INPUT_INVALID)}
            loading={saveMut.isPending}
            onClick={() => saveMut.mutate()}
          >
            {t('admin.recipe.saveButton')}
          </Button>
        ) : null}
        {mode === 'dormant' && canEdit ? (
          <Button
            type="button"
            variant="danger"
            loading={deleteDormantMut.isPending}
            onClick={() => setConfirmDeleteDormant(true)}
          >
            {t('admin.recipe.deleteDormant')}
          </Button>
        ) : null}
      </div>

      {mode !== 'dormant' && detail.product.productType === 'MENU_FNB' ? (
        <SkuModifierOverrides tenantSlug={tenantSlug} menuSkuId={selectedSkuId} canEdit={effectiveCanEdit} />
      ) : null}

      <Dialog
        open={confirmDeleteDormant}
        onOpenChange={setConfirmDeleteDormant}
        title={t('admin.recipe.deleteDormant')}
      >
        <p className="text-body text-ink-soft">{t('admin.recipe.deleteDormantConfirm')}</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setConfirmDeleteDormant(false)}
          >
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            variant="danger"
            loading={deleteDormantMut.isPending}
            onClick={() => deleteDormantMut.mutate()}
          >
            {t('admin.recipe.deleteDormant')}
          </Button>
        </div>
      </Dialog>

      {effectiveCanEdit ? (
        <SkuPickerDialog
          open={pickerOpen}
          onOpenChange={setPickerOpen}
          title={t('admin.skuPicker.titleIngredient')}
          mode="multi"
          queryKey={qk.ingredientSearch(tenantSlug, selectedSkuId)}
          fetchPage={({ search, offset }) =>
            searchIngredientOptionsFn({ data: { search, offset, excludeMenuSkuId: selectedSkuId } })
          }
          takenSkuIds={usedSkuIds}
          lockTaken
          onConfirm={addPicked}
        />
      ) : null}
    </div>
  )
}
