import { useSyncExternalStore } from 'react'

/** Chromium only; TypeScript's DOM library does not have this event. */
interface InstallPromptEvent extends Event {
  prompt(): Promise<unknown>
}

let deferred: InstallPromptEvent | null = null
const listeners = new Set<() => void>()

function emit(): void {
  listeners.forEach((listener) => listener())
}

// Registered at import time: the event can fire before any screen is mounted.
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    deferred = event as InstallPromptEvent
    emit()
  })
  window.addEventListener('appinstalled', () => {
    deferred = null
    emit()
  })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

async function install(): Promise<void> {
  const event = deferred
  if (!event) return
  // The browser allows each captured event to be used once.
  deferred = null
  emit()
  await event.prompt()
}

export function useInstallPrompt() {
  const canInstall = useSyncExternalStore(
    subscribe,
    () => deferred !== null,
    () => false,
  )
  return { canInstall, install }
}
