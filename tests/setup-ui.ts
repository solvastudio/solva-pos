import '@testing-library/jest-dom/vitest'
import { configure } from '@testing-library/react'
import { ensureAdminI18n } from '~/i18n'

// `findBy*`/`waitFor` give up after 1 s by default, which a loaded machine exceeds (tests pass alone).
configure({ asyncUtilTimeout: 5_000 })

// Admin/platform text is loaded on demand in the app; unit tests render both surfaces.
await ensureAdminI18n()

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
}

if (typeof Element !== 'undefined') {
  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = () => false
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {}
  }
}
