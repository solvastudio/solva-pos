import { useTranslation } from 'react-i18next'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { useMediaQuery } from '~/hooks/use-layout'
import { useInstallPrompt } from '~/pwa/install-prompt'

export function InstallCard() {
  const { t } = useTranslation()
  const { canInstall, install } = useInstallPrompt()
  const installed = useMediaQuery('(display-mode: standalone)')

  return (
    <Card className="flex flex-col gap-3 p-4">
      <h2 className="text-h3 font-semibold text-ink">{t('pos.install.title')}</h2>
      {installed ? (
        <p className="text-body text-ink-soft">{t('pos.install.installed')}</p>
      ) : (
        <>
          <p className="text-body text-ink-soft">{t('pos.install.body')}</p>
          {canInstall ? (
            <Button type="button" variant="primary" size="md" onClick={() => void install()}>
              {t('pos.install.action')}
            </Button>
          ) : (
            <p className="text-body text-ink">{t('pos.install.menuHint')}</p>
          )}
        </>
      )}
    </Card>
  )
}
