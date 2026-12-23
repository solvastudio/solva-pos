import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Card } from '~/components/ui/Card'
import { Chip } from '~/components/ui/Chip'
import { Input } from '~/components/ui/Input'
import { WedgeBuffer } from '~/pos/scanner/wedge-buffer'
import { detectCapabilities } from '~/pos/session/capabilities'

export function ScannerTestCard() {
  const { t } = useTranslation()
  const caps = detectCapabilities()
  const [scanInput, setScanInput] = useState('')
  const [scanDetected, setScanDetected] = useState<{ len: number; term: string } | null>(null)
  const [wedgeTestBuf] = useState(() => new WedgeBuffer())

  return (
    <Card className="flex flex-col gap-3 p-4">
      <h2 className="text-h3 font-semibold text-ink">{t('pos.settings.scannerHeading')}</h2>
      <div className="flex items-center justify-between text-body">
        <span className="text-ink-soft">{t('pos.settings.scannerCameraLabel')}</span>
        <Chip
          status={caps.barcodeDetector ? 'synced' : 'offline'}
          label={
            caps.barcodeDetector
              ? t('pos.settings.scannerSupported')
              : t('pos.settings.scannerUnsupported')
          }
        />
      </div>
      <label className="text-label font-medium text-ink" htmlFor="scanner-test-input">
        {t('pos.settings.scannerTestLabel')}
      </label>
      <Input
        id="scanner-test-input"
        value={scanInput}
        placeholder={t('pos.settings.scannerTestPlaceholder')}
        onChange={(e) => setScanInput(e.target.value)}
        onKeyDown={(e) => {
          const res = wedgeTestBuf.push({ key: e.key })
          if (res.matched) {
            setScanDetected({ len: res.matched.length, term: e.key })
            setScanInput(res.matched)
          }
        }}
      />
      {scanDetected ? (
        <p className="text-caption text-success-ink">
          {t('pos.settings.scannerTestResult', scanDetected)}
        </p>
      ) : null}
    </Card>
  )
}
