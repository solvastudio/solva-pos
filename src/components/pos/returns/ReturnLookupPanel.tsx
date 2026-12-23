import { useTranslation } from 'react-i18next'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { EmptyState } from '~/components/ui/EmptyState'
import { Input } from '~/components/ui/Input'
import { Search, WifiOff } from '~/components/ui/icons'
import type { useReturnSource } from './use-return-source'

export interface ReturnLookupPanelProps {
  /** The invoice number box is only shown when the screen was opened without a sale. */
  showSearch: boolean
  value: string
  onChange: (value: string) => void
  onLookup: () => void
  status: ReturnType<typeof useReturnSource>['lookupStatus']
  hasSource: boolean
}

export function ReturnLookupPanel({
  showSearch,
  value,
  onChange,
  onLookup,
  status,
  hasSource,
}: ReturnLookupPanelProps) {
  const { t } = useTranslation()
  return (
    <>
      {showSearch ? (
        <Card className="flex flex-col gap-3 p-4">
          <label className="text-label font-medium text-ink" htmlFor="return-lookup-input">
            {t('pos.return.lookupHeading')}
          </label>
          <div className="flex gap-2">
            <Input
              id="return-lookup-input"
              value={value}
              onChange={(e) => onChange(e.target.value)}
              placeholder={t('pos.return.lookupPlaceholder')}
            />
            <Button
              type="button"
              variant="primary"
              size="lg"
              loading={status === 'loading'}
              leadingIcon={<Search className="size-4" />}
              onClick={onLookup}
            >
              {t('pos.return.lookupButton')}
            </Button>
          </div>
          {status === 'not_found' ? (
            <p className="text-body text-ink-soft">{t('pos.history.remoteNotFound')}</p>
          ) : null}
          {status === 'error' ? (
            <p className="text-body text-danger-ink">{t('pos.history.remoteError')}</p>
          ) : null}
        </Card>
      ) : null}

      {status === 'offline' ? (
        <EmptyState
          icon={<WifiOff className="size-12" />}
          title={t('pos.return.offlineLookupTitle')}
          description={t('pos.return.offlineLookupDesc')}
          action={
            <Button type="button" variant="primary" size="md" onClick={onLookup}>
              {t('pos.return.retryLookup')}
            </Button>
          }
        />
      ) : null}

      {status === 'loading' && !hasSource ? (
        <p className="text-body text-ink-soft" role="status">
          {t('pos.return.checkingServer')}
        </p>
      ) : null}
    </>
  )
}
