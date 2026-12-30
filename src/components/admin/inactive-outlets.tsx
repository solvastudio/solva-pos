import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Switch } from '~/components/ui'

/** Price and availability screens leave switched-off outlets out unless asked (BR-TNT-006). */
export function useVisibleOutlets<T extends { isActive?: boolean }>(outlets: readonly T[]) {
  const [showInactive, setShowInactive] = useState(false)
  const hasInactive = outlets.some((o) => o.isActive === false)
  const visible = showInactive ? [...outlets] : outlets.filter((o) => o.isActive !== false)
  return { visible, hasInactive, showInactive, setShowInactive }
}

export function ShowInactiveOutlets({
  state,
}: {
  state: { hasInactive: boolean; showInactive: boolean; setShowInactive: (value: boolean) => void }
}) {
  const { t } = useTranslation()
  return state.hasInactive ? (
    <Switch
      label={t('admin.settings.outlet.showInactive')}
      checked={state.showInactive}
      onCheckedChange={state.setShowInactive}
    />
  ) : null
}
