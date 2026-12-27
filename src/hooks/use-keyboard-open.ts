import { useEffect, useState } from 'react'

/** Smaller drops are browser toolbars showing or hiding, not a keyboard. */
const KEYBOARD_MIN_PX = 150

const NON_TEXT_INPUTS = new Set(['button', 'checkbox', 'color', 'file', 'radio', 'range', 'reset', 'submit'])

function isTextField(element: Element | null): boolean {
  if (element instanceof HTMLTextAreaElement) return true
  if (element instanceof HTMLInputElement) return !NON_TEXT_INPUTS.has(element.type)
  return element instanceof HTMLElement && Boolean(element.isContentEditable)
}

/** True while an on-screen keyboard is taking up part of the viewport. */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    // Tallest viewport seen per width, so rotating the phone does not look like a keyboard.
    const tallest = new Map<number, number>()
    const update = () => {
      const width = Math.round(viewport.width)
      const height = viewport.height
      const max = Math.max(tallest.get(width) ?? 0, height)
      tallest.set(width, max)
      setOpen(isTextField(document.activeElement) && max - height > KEYBOARD_MIN_PX)
    }
    update()
    viewport.addEventListener('resize', update)
    document.addEventListener('focusin', update)
    return () => {
      viewport.removeEventListener('resize', update)
      document.removeEventListener('focusin', update)
    }
  }, [])

  return open
}
