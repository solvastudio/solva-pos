import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '~/components/ui'
import type { StockDocKind } from '~/lib/contracts/inventory'
import { CancelDraftDialog } from './CancelDraftDialog'

export interface StockDocFooterProps {
  /** Document type for the cancel-draft dialog. */
  kind: StockDocKind
  /** Id of the saved draft; `null` while the document has never been saved. */
  draftId: string | null
  /** Draft number shown in the cancel-draft dialog. */
  docNo: string | null
  /** Text of the primary button, e.g. the "Post receipt" label. */
  postLabel: string
  saving: boolean
  posting: boolean
  onSaveDraft: () => void
  onPost: () => void
  /** Closes the form; also called after the draft was canceled. */
  onDone: () => void
  /** Called after the draft was canceled; defaults to `onDone`. Lets a page skip the unsaved-changes dialog. */
  onCanceled?: () => void
  /** Look of the button that closes the form without saving. */
  closeVariant?: 'secondary' | 'danger'
}

/** Footer of a stock document form: close, cancel draft, save draft and post (DESIGN SCR-A06, CMP-40). */
export function StockDocFooter({
  kind,
  draftId,
  docNo,
  postLabel,
  saving,
  posting,
  onSaveDraft,
  onPost,
  onDone,
  onCanceled,
  closeVariant = 'secondary',
}: StockDocFooterProps) {
  const { t } = useTranslation()
  const [cancelOpen, setCancelOpen] = useState(false)

  return (
    <>
      <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
        <Button variant={closeVariant} size="md" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        {draftId ? (
          <Button variant="secondary" size="md" onClick={() => setCancelOpen(true)}>
            {t('admin.stock.cancel.button')}
          </Button>
        ) : null}
        <Button variant="secondary" size="md" loading={saving} onClick={onSaveDraft}>
          {t('admin.stock.gr.saveDraft')}
        </Button>
        {/* A new document is saved as a draft before it can be posted (DESIGN SCR-A06). */}
        {draftId ? (
          <Button variant="primary" size="md" loading={posting} onClick={onPost}>
            {postLabel}
          </Button>
        ) : null}
      </div>
      {draftId ? (
        <CancelDraftDialog
          open={cancelOpen}
          kind={kind}
          id={draftId}
          docNo={docNo ?? ''}
          onClose={() => setCancelOpen(false)}
          onCanceled={() => {
            setCancelOpen(false)
            ;(onCanceled ?? onDone)()
          }}
        />
      ) : null}
    </>
  )
}
