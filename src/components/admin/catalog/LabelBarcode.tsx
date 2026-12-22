import { memo } from 'react'
import { encodeEanPattern } from '~/modules/catalog/shared'

/** Bars as SVG rects for EAN/UPC; plain text for any other barcode (BR-CAT-033). */
// Memoized: a sheet can hold 2400 labels and re-renders on every quantity keystroke.
export const LabelBarcode = memo(function LabelBarcode({ barcode }: { barcode: string }) {
  const pattern = encodeEanPattern(barcode)
  if (!pattern) {
    return <div className="solva-label-digits">{barcode}</div>
  }
  const quiet = 9
  const width = pattern.modules.length + quiet * 2
  const bars: Array<{ x: number; w: number }> = []
  let i = 0
  while (i < pattern.modules.length) {
    if (pattern.modules[i] === '1') {
      let j = i
      while (j < pattern.modules.length && pattern.modules[j] === '1') j += 1
      bars.push({ x: quiet + i, w: j - i })
      i = j
    } else {
      i += 1
    }
  }
  return (
    <div>
      <svg
        className="solva-label-bars"
        viewBox={`0 0 ${width} 40`}
        preserveAspectRatio="none"
        role="img"
        aria-label={barcode}
      >
        {bars.map((b) => (
          <rect key={b.x} x={b.x} y={0} width={b.w} height={40} fill="currentColor" />
        ))}
      </svg>
      <div className="solva-label-digits">{barcode}</div>
    </div>
  )
})
