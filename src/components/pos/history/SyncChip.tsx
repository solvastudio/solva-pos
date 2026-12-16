import { useTranslation } from 'react-i18next'
import { Chip } from '~/components/ui/Chip'
import type { SaleRecord } from '~/pos/db/types'

/** Sync state of a sale or credit note in the POS history. */
export function SyncChip({ status }: { status: SaleRecord['sync_status'] }) {
  const { t } = useTranslation()
  if (status === 'SYNCED') return <Chip status="synced" label={t('pos.history.syncSynced')} />
  if (status === 'FAILED') {
    return <Chip status="needs_attention" label={t('pos.history.syncAttention')} />
  }
  return <Chip status="pending" label={t('pos.history.syncPending')} />
}
