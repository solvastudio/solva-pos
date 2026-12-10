import { useTranslation } from 'react-i18next'
import { Button, Card, Check } from '~/components/ui'
import type { CommitImportResult } from '~/modules/catalog/shared'

export interface ImportDoneStepProps {
  commitResult: CommitImportResult
  onStartAnother: () => void
}

/** Step 3 of the import wizard: the result. */
export function ImportDoneStep({ commitResult, onStartAnother }: ImportDoneStepProps) {
  const { t } = useTranslation()

  return (
    <Card padding="admin" className="flex flex-col items-center gap-4 py-8 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-success-soft text-success-ink">
        <Check className="size-6" aria-hidden="true" />
      </div>
      <div className="flex flex-col gap-1">
        <h3 className="text-h2 font-semibold text-ink">{t('admin.import.doneTitle')}</h3>
        <p aria-live="polite" className="text-body text-ink-soft">
          {commitResult.versionBumped
            ? t('admin.import.doneVersionBumped')
            : t('admin.import.doneNoChanges')}
        </p>
      </div>
      {commitResult.autoCodes && commitResult.autoCodes.length > 0 ? (
        <div className="flex w-full max-w-md flex-col gap-2 text-left">
          <h4 className="text-body font-semibold text-ink">{t('admin.import.autoCodesTitle')}</h4>
          <ul className="max-h-64 divide-y divide-line overflow-y-auto rounded-sm border border-line">
            {commitResult.autoCodes.map((c) => (
              <li key={c.code} className="px-3 py-2 text-caption text-ink">
                {t('admin.import.autoCodeItem', { name: c.name, code: c.code })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <Button
        type="button"
        onClick={onStartAnother}
      >
        {t('admin.import.startAnother')}
      </Button>
    </Card>
  )
}
