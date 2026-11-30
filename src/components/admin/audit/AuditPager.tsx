import { useTranslation } from 'react-i18next'
import { Button } from '~/components/ui'

export interface AuditPagerProps {
  from: number
  to: number
  total: number
  page: number
  totalPages: number
  canPrev: boolean
  canNext: boolean
  onPrev: () => void
  onNext: () => void
}

export function AuditPager({ from, to, total, page, totalPages, canPrev, canNext, onPrev, onNext }: AuditPagerProps) {
  const { t } = useTranslation()
  if (total === 0) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-body-sm text-ink-soft">
      <span className="tabular-nums">{t('common.showingRows', { from, to, total })}</span>
      <div className="flex items-center gap-2">
        <Button variant="secondary" size="md" disabled={!canPrev} onClick={onPrev}>
          {t('common.previous')}
        </Button>
        <span className="px-2 tabular-nums">{t('common.pageOf', { page, totalPages })}</span>
        <Button variant="secondary" size="md" disabled={!canNext} onClick={onNext}>
          {t('common.next')}
        </Button>
      </div>
    </div>
  )
}
