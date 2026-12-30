import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ShowInactiveOutlets, useVisibleOutlets } from '~/components/admin/inactive-outlets'
import { useTranslate } from '~/hooks/use-translate'
import { Button, Checkbox, Dialog, useToast } from '~/components/ui'
import { setModifierOutletBlocksFn } from '~/functions/catalog/modifier.fn'
import type { ModifierView } from '~/modules/catalog/shared'
import { outletOptionsQueryOptions } from '~/queries/identity.queries'
import { qk } from '~/queries/keys'

export interface ModifierOutletDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  tenantSlug: string
  productId: string
  /** The option being edited; null while closed. */
  modifier: ModifierView | null
  /** How many products use the option's group (shows a note when above one). */
  linkedProductCount: number
}

/** Per-outlet availability of one modifier option (BR-FNB-019). Checked = available. */
export function ModifierOutletDialog({
  open,
  onOpenChange,
  tenantSlug,
  productId,
  modifier,
  linkedProductCount,
}: ModifierOutletDialogProps) {
  const { t } = useTranslation()
  const translate = useTranslate()
  const toast = useToast()
  const queryClient = useQueryClient()
  const { data: outlets = [] } = useQuery({ ...outletOptionsQueryOptions(tenantSlug), enabled: open })

  const shown = useVisibleOutlets(outlets)
  const initialUnavailable = useMemo(
    () => new Set(modifier?.unavailableOutletIds ?? []),
    [modifier],
  )
  const [unavailable, setUnavailable] = useState<ReadonlySet<string>>(initialUnavailable)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  // Reset the draft each time the dialog opens for an option.
  useEffect(() => {
    if (open) {
      setUnavailable(initialUnavailable)
      setErrorMsg(null)
    }
  }, [open, initialUnavailable])

  const mutation = useMutation({
    retry: 0,
    mutationFn: () => {
      // Send only outlets whose state changed, within the outlets shown to this user.
      const changes = outlets
        .filter((o) => unavailable.has(o.id) !== initialUnavailable.has(o.id))
        .map((o) => ({ outletId: o.id, available: !unavailable.has(o.id) }))
      return setModifierOutletBlocksFn({ data: { modifierId: modifier!.id, changes } })
    },
    onSuccess: (res) => {
      if (!res.ok) {
        setErrorMsg(translate(res.errorKey, res.errorParams))
        return
      }
      queryClient.invalidateQueries({ queryKey: qk.productModifierGroups(tenantSlug, productId) })
      queryClient.invalidateQueries({ queryKey: qk.modifierGroups(tenantSlug) })
      toast.show({ tone: 'success', message: t('admin.modifier.outletSaved') })
      onOpenChange(false)
    },
    onError: (err) => setErrorMsg(err.message),
  })

  const changed = outlets.some((o) => unavailable.has(o.id) !== initialUnavailable.has(o.id))

  function handleSave() {
    if (!modifier) return
    // Nothing changed: close without calling the server.
    if (!changed) {
      onOpenChange(false)
      return
    }
    mutation.mutate()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('admin.modifier.outletDialogTitle', { name: modifier?.name ?? '' })}
      description={t('admin.modifier.outletDialogHint')}
      size="md"
      dirty={changed}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button type="button" loading={mutation.isPending} onClick={handleSave}>
            {t('admin.modifier.outletSave')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {linkedProductCount > 1 ? (
          <p className="text-body-sm text-ink-soft">
            {t('admin.modifier.outletSharedNote', { count: linkedProductCount })}
          </p>
        ) : null}
        <ShowInactiveOutlets state={shown} />
        {outlets.length === 0 ? (
          <p className="text-body-sm text-ink-soft">{t('admin.modifier.outletNoneAvailable')}</p>
        ) : (
          <div className="flex flex-col gap-1">
            {shown.visible.map((o) => (
              <Checkbox
                key={o.id}
                label={`${o.code} · ${o.name}`}
                checked={!unavailable.has(o.id)}
                onCheckedChange={(available) =>
                  setUnavailable((prev) => {
                    const next = new Set(prev)
                    if (available) next.delete(o.id)
                    else next.add(o.id)
                    return next
                  })
                }
              />
            ))}
          </div>
        )}
        {errorMsg ? (
          <p role="alert" className="text-body-sm text-danger-ink">
            {errorMsg}
          </p>
        ) : null}
      </div>
    </Dialog>
  )
}
