import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { reportActionError } from '~/components/pos/report-action-error'
import { useToast } from '~/components/ui/Toast'

/**
 * Every bill write goes through this: a failed one must not look like it worked. A toast, because on
 * phones the bill covers the screen's own error banner.
 */
export function useBillAction() {
  const { t } = useTranslation()
  const { show } = useToast()
  return useCallback(
    async (action: () => Promise<unknown>) => {
      try {
        await action()
      } catch (err) {
        show({ tone: 'danger', message: t(reportActionError(err, 'pos.error.actionFailed')) })
      }
    },
    [show, t],
  )
}
