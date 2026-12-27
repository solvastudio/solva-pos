import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export interface PosShellSlots {
  notice: HTMLElement | null
  headerAction: HTMLElement | null
  main: HTMLElement | null
}

export const PosShellSlotsContext = createContext<PosShellSlots | null>(null)

/** Renders into a shell slot; without a shell (screen tests) it renders in place. */
function Slot({ name, children }: { name: 'notice' | 'headerAction'; children: ReactNode }) {
  const slots = useContext(PosShellSlotsContext)
  if (!slots) return <>{children}</>
  const target = slots[name]
  return target ? createPortal(children, target) : null
}

export function ShellNotice({ children }: { children: ReactNode }) {
  return <Slot name="notice">{children}</Slot>
}

export function ShellHeaderAction({ children }: { children: ReactNode }) {
  return <Slot name="headerAction">{children}</Slot>
}

/** The shell's scrolling area, or null when rendered without a shell. */
export function usePosMain(): HTMLElement | null {
  return useContext(PosShellSlotsContext)?.main ?? null
}
