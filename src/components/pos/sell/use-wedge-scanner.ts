import { useEffect, useRef } from 'react'
import { isWedgeIgnoredTarget, WedgeBuffer } from '~/pos/scanner/wedge-buffer'

/**
 * Listens for keyboard-wedge barcode scans on the whole window. `onSearchScan` runs when the scan was typed into the
 * search box (marked `data-scanner-search`), so the caller can clear the scanned text.
 */
export function useWedgeScanner(onScan: (barcode: string) => void | Promise<void>, onSearchScan: () => void): void {
  const onScanRef = useRef(onScan)
  const onSearchScanRef = useRef(onSearchScan)
  useEffect(() => {
    onScanRef.current = onScan
    onSearchScanRef.current = onSearchScan
  }, [onScan, onSearchScan])

  useEffect(() => {
    const wedge = new WedgeBuffer()
    const onKeyDown = (e: KeyboardEvent) => {
      if (isWedgeIgnoredTarget(e.target)) {
        wedge.reset()
        return
      }
      const res = wedge.push({ key: e.key, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey })
      if (res.matched) {
        e.preventDefault()
        if (e.target && (e.target as HTMLElement).dataset?.scannerSearch === 'true') {
          onSearchScanRef.current()
        }
        void onScanRef.current(res.matched)
      }
    }
    // Capture phase: the scanner must claim its Enter before the search input's own Enter handler.
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])
}
