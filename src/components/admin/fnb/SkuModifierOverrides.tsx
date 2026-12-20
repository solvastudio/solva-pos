import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useTranslate } from '~/hooks/use-translate'
import { Button, Card, Chip, Dialog, useToast } from '~/components/ui'
import { clearModifierSkuOverrideFn } from '~/functions/catalog/modifier.fn'
import type { SkuModifierOptionView } from '~/modules/catalog/shared'
import { skuModifierOptionsQueryOptions } from '~/queries/catalog.queries'
import { qk } from '~/queries/keys'
import { ModifierSkuOverrideDialog } from './ModifierSkuOverrideDialog'

export interface SkuModifierOverridesProps {
  tenantSlug: string
  menuSkuId: string
  canEdit: boolean
}

export function SkuModifierOverrides({ tenantSlug, menuSkuId, canEdit }: SkuModifierOverridesProps) {
  const { t } = useTranslation()
  const translate = useTranslate()
  const toast = useToast()
  const queryClient = useQueryClient()
  const { data: options } = useQuery(skuModifierOptionsQueryOptions(tenantSlug, menuSkuId))
  const [editing, setEditing] = useState<SkuModifierOptionView | null>(null)
  const [resetting, setResetting] = useState<SkuModifierOptionView | null>(null)

  const resetMut = useMutation({
    retry: 0,
    mutationFn: (modifierId: string) => clearModifierSkuOverrideFn({ data: { menuSkuId, modifierId } }),
    onSuccess: (res) => {
      setResetting(null)
      if (!res.ok) {
        toast.show({ tone: 'danger', message: translate(res.errorKey, res.errorParams) })
        return
      }
      queryClient.invalidateQueries({ queryKey: qk.skuModifierOptions(tenantSlug, menuSkuId) })
      queryClient.invalidateQueries({ queryKey: qk.modifierGroups(tenantSlug) })
      toast.show({ tone: 'success', message: t('admin.modifier.overrideResetDone') })
    },
    onError: (err) => {
      setResetting(null)
      toast.show({ tone: 'danger', message: err.message })
    },
  })

  if (!options || options.length === 0) return null

  return (
    <section className="flex flex-col gap-3" aria-labelledby="sku-override-title">
      <div>
        <h3 id="sku-override-title" className="text-h3 font-semibold text-ink">
          {t('admin.modifier.overrideSectionTitle')}
        </h3>
        <p className="text-body-sm text-ink-soft">{t('admin.modifier.overrideSectionHint')}</p>
      </div>
      <Card className="divide-y divide-line p-0">
        {options.map((opt) => {
          const custom = opt.overrideIngredients !== null
          const status = !custom
            ? t('admin.modifier.overrideStatusDefault')
            : opt.overrideIngredients!.length === 0
              ? t('admin.modifier.overrideStatusEmpty')
              : t('admin.modifier.overrideStatusCustom', { count: opt.overrideIngredients!.length })
          return (
            <div key={opt.modifierId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <div className="text-body font-medium text-ink">
                  {`${opt.groupName}: ${opt.modifierName}`}
                </div>
                <div className="mt-1">
                  <Chip status={custom ? 'active' : 'inactive'} label={status} />
                </div>
              </div>
              {canEdit ? (
                <div className="flex gap-2">
                  <Button type="button" variant="secondary" size="sm" onClick={() => setEditing(opt)}>
                    {t('admin.modifier.overrideEdit')}
                  </Button>
                  {custom ? (
                    <Button type="button" variant="ghost" size="sm" onClick={() => setResetting(opt)}>
                      {t('admin.modifier.overrideReset')}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          )
        })}
      </Card>

      <ModifierSkuOverrideDialog
        open={editing !== null}
        onOpenChange={(next) => {
          if (!next) setEditing(null)
        }}
        tenantSlug={tenantSlug}
        menuSkuId={menuSkuId}
        option={editing}
      />

      <Dialog
        open={resetting !== null}
        onOpenChange={(next) => {
          if (!next) setResetting(null)
        }}
        title={t('admin.modifier.overrideResetTitle')}
      >
        <p className="text-body text-ink-soft">
          {t('admin.modifier.overrideResetConfirm', { name: resetting?.modifierName ?? '' })}
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => setResetting(null)}>
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            variant="danger"
            loading={resetMut.isPending}
            onClick={() => resetting && resetMut.mutate(resetting.modifierId)}
          >
            {t('admin.modifier.overrideReset')}
          </Button>
        </div>
      </Dialog>
    </section>
  )
}
