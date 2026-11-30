import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, SidePanel } from '~/components/ui'
import { AuditHistoryList } from './AuditHistoryList'

export interface AuditHistoryButtonProps {
  entityType: string
  entityId: string
  canViewSensitive: boolean
}

/** Opens the history of one record in a side panel. Render it only for holders of `audit.view`. */
export function AuditHistoryButton({
  entityType,
  entityId,
  canViewSensitive,
}: AuditHistoryButtonProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="secondary" size="md" onClick={() => setOpen(true)}>
        {t('admin.audit.history.tabLabel')}
      </Button>
      <SidePanel open={open} onOpenChange={setOpen} title={t('admin.audit.history.tabLabel')}>
        {open ? (
          <AuditHistoryList
            entityType={entityType}
            entityId={entityId}
            canViewSensitive={canViewSensitive}
          />
        ) : null}
      </SidePanel>
    </>
  )
}
