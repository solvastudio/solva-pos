import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLang } from '~/hooks/use-lang'
import type { usePosShellActions } from '~/components/pos/shell/use-pos-shell-actions'
import { Card } from '~/components/ui/Card'
import { Segmented } from '~/components/ui/Segmented'
import { changeLocale } from '~/i18n'
import { APP_VERSION } from '~/lib/app-version'
import { SCHEMA_VERSION } from '~/lib/contracts'
import type { LocaleId } from '~/lib/kernel'
import { getMeta, setMeta } from '~/pos/data/meta.repo'
import { useSyncState } from '~/pos/hooks/use-sync-state'
import { reportLoadFailure } from '~/pos/state/load-failure'

/** Language choice and facts about this device. */
export function DeviceCards({ shell }: { shell: ReturnType<typeof usePosShellActions> }) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const { syncState } = useSyncState()
  const [clockOffsetMs, setClockOffsetMs] = useState(0)

  useEffect(() => {
    if (!shell.db) return
    const db = shell.db
    let cancelled = false
    void getMeta(db, 'clock')
      .then((clock) => {
        if (!cancelled && clock) setClockOffsetMs(clock.offset_ms)
      })
      .catch((err: unknown) => {
        if (!cancelled) reportLoadFailure(err)
      })
    return () => {
      cancelled = true
    }
  }, [shell.db])

  async function handleLanguageSelect(nextLocale: string) {
    const chosen: LocaleId = nextLocale === 'en-US' ? 'en-US' : 'id-ID'
    await changeLocale(chosen)
    if (shell.db) {
      await setMeta(shell.db, 'locale', chosen)
    }
  }

  const appVersion = typeof APP_VERSION === 'string' ? APP_VERSION : 'dev'
  return (
    <>
      <Card className="flex flex-col gap-3 p-4">
        <h2 className="text-h3 font-semibold text-ink">{t('pos.settings.languageHeading')}</h2>
        <p className="text-body text-ink-soft">{t('pos.settings.languageHint')}</p>
        <Segmented
          ariaLabel={t('pos.settings.languageHeading')}
          value={locale}
          onChange={(v) => void handleLanguageSelect(v)}
          options={[
            { value: 'id-ID', label: t('sys.lang.id') },
            { value: 'en-US', label: t('sys.lang.en') },
          ]}
        />
      </Card>

      <Card className="flex flex-col gap-3 p-4">
        <h2 className="text-h3 font-semibold text-ink">{t('pos.settings.deviceHeading')}</h2>
        <dl className="flex flex-col gap-1.5 text-body">
          <div className="flex justify-between">
            <dt className="text-ink-soft">{t('pos.settings.outletLabel')}</dt>
            <dd className="font-medium text-ink">{shell.outletLabel ?? '-'}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-ink-soft">{t('pos.settings.versionLabel')}</dt>
            <dd className="font-mono text-ink">
              {`Solva POS ${appVersion} · v${SCHEMA_VERSION}`}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-ink-soft">{t('pos.settings.clockOffsetLabel')}</dt>
            <dd className="font-mono text-ink">{`${clockOffsetMs} ms`}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-ink-soft">{t('pos.settings.lastSyncLabel')}</dt>
            <dd className="text-ink">
              {syncState.lastSuccessAt
                ? new Date(syncState.lastSuccessAt).toLocaleString(locale)
                : t('pos.settings.neverSynced')}
            </dd>
          </div>
        </dl>
      </Card>
    </>
  )
}
