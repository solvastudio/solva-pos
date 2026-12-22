import { memo } from 'react'
import { LABELS_PER_PAGE } from '~/modules/catalog/shared'
import { LabelBarcode } from './LabelBarcode'

export interface PrintableLabel {
  key: string
  name: string
  price: string | null
  barcode: string
}

export interface LabelSheetProps {
  labels: readonly PrintableLabel[]
}

// Memoized so a deferred `labels` value really does skip the sheet on the urgent render.
export const LabelSheet = memo(function LabelSheet({ labels }: LabelSheetProps) {
  const pages: Array<readonly PrintableLabel[]> = []
  for (let i = 0; i < labels.length; i += LABELS_PER_PAGE) {
    pages.push(labels.slice(i, i + LABELS_PER_PAGE))
  }
  return (
    <div id="label-sheet">
      {pages.map((page, p) => (
        <div key={p} className="solva-label-page">
          {page.map((l) => (
            <div key={l.key} className="solva-label">
              <div className="solva-label-name">{l.name}</div>
              <div className="solva-label-price">{l.price ?? ''}</div>
              <LabelBarcode barcode={l.barcode} />
            </div>
          ))}
        </div>
      ))}
    </div>
  )
})
