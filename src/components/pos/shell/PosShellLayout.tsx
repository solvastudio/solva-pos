import { useMemo, useState, type ReactNode } from 'react'
import type { BootResult } from '~/pos/boot/boot'
import { PosWorkspaceShell } from './PosWorkspaceShell'
import type { ShellRoute } from './shell-routes'
import { PosShellSlotsContext } from './shell-slots'
import { usePosShellActions } from './use-pos-shell-actions'

export interface PosShellLayoutProps {
  tenant: string
  bootResult: BootResult
  route: ShellRoute
  children: ReactNode
}

export function PosShellLayout({ tenant, bootResult, route, children }: PosShellLayoutProps) {
  const shell = usePosShellActions(tenant, bootResult)
  const [notice, setNotice] = useState<HTMLElement | null>(null)
  const [headerAction, setHeaderAction] = useState<HTMLElement | null>(null)
  const [main, setMain] = useState<HTMLElement | null>(null)
  const slots = useMemo(() => ({ notice, headerAction, main }), [notice, headerAction, main])

  return (
    <PosShellSlotsContext.Provider value={slots}>
      <PosWorkspaceShell
        tenantName={shell.tenantName}
        tenantSlug={shell.cleanSlug}
        outletLabel={shell.outletLabel}
        staffName={shell.staffName || undefined}
        shiftOpen={Boolean(shell.openShift)}
        registerType={shell.device?.register_type}
        activeNav={route.activeNav}
        onSyncNow={route.sync ? shell.handleSyncNow : undefined}
        onLocaleChange={shell.handleLocaleChange}
        onLockScreen={route.lock ? () => void shell.handleLockScreen() : undefined}
        onSwitchStaff={shell.handleSwitchStaff}
        noticeRef={setNotice}
        headerActionRef={setHeaderAction}
        mainRef={setMain}
        hideHeaderOnPhone={route.hideHeaderOnPhone}
        hideBottomNav={route.task}
      >
        {children}
      </PosWorkspaceShell>
    </PosShellSlotsContext.Provider>
  )
}
