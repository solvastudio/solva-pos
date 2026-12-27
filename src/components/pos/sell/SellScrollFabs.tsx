import { lazy, Suspense, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScanBarcode, Search } from '~/components/ui/icons'
import { isCameraScanSupported } from '~/pos/scanner/camera'

const LazyCameraScanModal = lazy(() =>
  import('../scanner/CameraScanModal').then((m) => ({
    default: m.CameraScanModal,
  })),
)

export interface SellScrollFabsProps {
  /** The search field; the buttons appear while it is scrolled out of view. */
  watch: HTMLElement | null
  /** The scrolling area that `watch` lives in. */
  root: HTMLElement | null
  onSearch: () => void
  onScanned?: (code: string) => void
}

const FAB_CLASS =
  'flex size-14 items-center justify-center rounded-full bg-action text-on-action shadow-popover focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:outline-none'

export function SellScrollFabs({ watch, root, onSearch, onScanned }: SellScrollFabsProps) {
  const { t } = useTranslation()
  const [hidden, setHidden] = useState(false)
  const [cameraOpen, setCameraOpen] = useState(false)

  useEffect(() => {
    if (!watch || !root || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      ([entry]) => setHidden(entry ? !entry.isIntersecting : false),
      { root },
    )
    observer.observe(watch)
    return () => observer.disconnect()
  }, [watch, root])

  return (
    <>
      {hidden ? (
        <div className="fixed right-4 bottom-36 z-sticky flex flex-col gap-3 wide:hidden">
          <button type="button" aria-label={t('pos.search.fabSearch')} onClick={onSearch} className={FAB_CLASS}>
            <Search className="size-6" aria-hidden="true" />
          </button>
          {onScanned && isCameraScanSupported() ? (
            <button
              type="button"
              aria-label={t('pos.search.fabScan')}
              onClick={() => setCameraOpen(true)}
              className={FAB_CLASS}
            >
              <ScanBarcode className="size-6" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}
      {cameraOpen && onScanned ? (
        <Suspense fallback={null}>
          <LazyCameraScanModal open={cameraOpen} onOpenChange={setCameraOpen} onDetected={onScanned} />
        </Suspense>
      ) : null}
    </>
  )
}
