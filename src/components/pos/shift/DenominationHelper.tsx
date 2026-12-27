import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '~/components/ui/Button'
import { Input } from '~/components/ui/Input'
import { useLang } from '~/hooks/use-lang'
import { formatMoney, toMoney } from '~/lib/kernel'
import { RUPIAH_DENOMINATIONS, sumDenominations } from '~/pos/domain/cash-count'

export function DenominationHelper({ onTotal }: { onTotal: (total: number) => void }) {
  const { t } = useTranslation()
  const { locale } = useLang()
  const [open, setOpen] = useState(false)
  const [counts, setCounts] = useState<Record<number, number>>({})

  function handleChange(value: number, raw: string) {
    const digits = raw.replace(/\D/g, '').slice(0, 4)
    const next = { ...counts, [value]: digits ? Number(digits) : 0 }
    setCounts(next)
    onTotal(sumDenominations(next))
  }

  return (
    <div className="flex flex-col gap-2">
      <div>
        <Button type="button" variant="ghost" size="sm" onClick={() => setOpen((v) => !v)}>
          {t('pos.closeShift.helpCount')}
        </Button>
      </div>
      {open ? (
        <div className="grid grid-cols-1 gap-2 rounded-control border border-line bg-surface-subtle p-3 sm:grid-cols-2">
          {RUPIAH_DENOMINATIONS.map((denom) => (
            <label key={denom} className="flex items-center justify-between gap-2">
              <span className="font-mono text-body-sm text-ink">
                {formatMoney(toMoney(denom), locale)}
              </span>
              <Input
                inputMode="numeric"
                className="w-20 text-right font-mono"
                value={counts[denom] ? String(counts[denom]) : ''}
                onChange={(e) => handleChange(denom, e.target.value)}
              />
            </label>
          ))}
        </div>
      ) : null}
    </div>
  )
}
