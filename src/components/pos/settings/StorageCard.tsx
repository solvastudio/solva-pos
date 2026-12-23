import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { Chip } from '~/components/ui/Chip'
import { RefreshCw } from '~/components/ui/icons'
import type { SolvaDb } from '~/pos/db/solva-db'
import { refreshStorageMeta, type PersistStatus } from '~/pos/maintenance/storage'
import { reportLoadFailure } from '~/pos/state/load-failure'

export function StorageCard({ db }: { db: SolvaDb | null }) {
  const { t } = useTranslation()
  const [storageInfo, setStorageInfo] = useState<{ persist: PersistStatus; usedPct: number }>({
    persist: 'UNKNOWN',
    usedPct: 0,
  })
  useEffect(() => {
    if (!db) return
    let cancelled = false
    void refreshStorageMeta(db)
      .then((st) => {
        if (!cancelled) setStorageInfo({ persist: st.persist, usedPct: st.usedPct })
      })
      .catch((err: unknown) => {
        if (!cancelled) reportLoadFailure(err)
      })
    return () => {
      cancelled = true
    }
  }, [db])

  async function handleRefreshStorage() {
    if (!db) return
    const st = await refreshStorageMeta(db)
    setStorageInfo({ persist: st.persist, usedPct: st.usedPct })
  }

  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-h3 font-semibold text-ink">{t('pos.settings.storageHeading')}</h2>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          leadingIcon={<RefreshCw className="size-4" />}
          onClick={() => void handleRefreshStorage()}
        >
          {t('pos.settings.storageRefresh')}
        </Button>
      </div>
      <div className="flex items-center justify-between text-body">
        <span className="text-ink-soft">{t('pos.settings.storagePersistLabel')}</span>
        <Chip
          status={storageInfo.persist === 'GRANTED' ? 'synced' : 'pending'}
          label={
            storageInfo.persist === 'GRANTED'
              ? t('pos.settings.storagePersistGranted')
              : storageInfo.persist === 'DENIED'
                ? t('pos.settings.storagePersistDenied')
                : t('pos.settings.storagePersistUnknown')
          }
        />
      </div>
      <div className="flex items-center justify-between text-body">
        <span className="text-ink-soft">{t('pos.settings.storageUsageLabel')}</span>
        <span className="font-mono text-ink">{`${storageInfo.usedPct.toFixed(1)}%`}</span>
      </div>
      {storageInfo.usedPct >= 70 ? (
        <p className="text-caption text-warning-ink">{t('pos.settings.storageWarning')}</p>
      ) : null}
    </Card>
  )
}
