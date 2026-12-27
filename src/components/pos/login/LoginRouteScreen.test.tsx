// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeLocale } from '~/i18n'
import type { BootResult } from '~/pos/boot/boot'
import { getMeta } from '~/pos/data/meta.repo'
import { verifyStaffPin } from '~/pos/session/pin-verify'
import { LoginRouteScreen } from './LoginRouteScreen'

const loginState = vi.hoisted(() => ({
  staff: [{ userId: 'u1', displayName: 'Dewi', roleNames: [] }],
  lockStates: new Map(),
  epochByUser: new Map(),
  clockMeta: null,
  registerLabel: undefined,
  // A locked screen preselects this staff member, so the keypad is ready at once.
  idleLockStaffId: 'u1' as string | null,
  openShiftOwner: null as { userId: string; name: string } | null,
  loaded: true,
  reload: async () => {},
  clearIdleLock: () => {},
}))

vi.mock('~/components/pos/login/use-login-state', () => ({ useLoginState: () => loginState }))
vi.mock('~/components/layout/PosShell', () => ({
  PosShell: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))
vi.mock('~/hooks/use-tenant-navigate', () => ({ useTenantNavigate: () => vi.fn() }))
vi.mock('~/pos/data/meta.repo', () => ({ getMeta: vi.fn(async () => undefined), setMeta: async () => {} }))
vi.mock('~/pos/sync', () => ({ kickActiveSync: vi.fn() }))
vi.mock('~/pos/session/pin-verify', () => ({ verifyStaffPin: vi.fn() }))

const bootResult = {
  kind: 'READY',
  db: {},
  device: { device_id: 'd1', register_id: 'r1', outlet_id: 'o1' },
  tenant: { name: 'Acme' },
  state: { kind: 'OK' },
} as unknown as BootResult

function typeDigits(digits: string) {
  for (const key of digits) fireEvent.keyDown(window, { key })
}

// A submit reads the clock before its first await, so these calls count the submits without waiting.
const submits = () => vi.mocked(getMeta).mock.calls.length
// The first submit loads the verifier module lazily, which can take over a second on a busy machine.
const SLOW = { timeout: 10_000 }

beforeEach(async () => {
  await changeLocale('en-US')
  vi.mocked(getMeta).mockClear()
  vi.mocked(verifyStaffPin).mockReset()
  vi.mocked(verifyStaffPin).mockResolvedValue({ ok: false, reason: 'WRONG_PIN', remaining: 4 })
})

afterEach(() => {
  cleanup()
})

describe('LoginRouteScreen PIN entry', () => {
  it('verifies once on the sixth digit and starts over after a wrong PIN', async () => {
    render(<LoginRouteScreen tenant="acme" bootResult={bootResult} />)

    typeDigits('48271')
    expect(submits()).toBe(0)
    typeDigits('99')
    await screen.findByRole('alert', {}, SLOW)
    expect(verifyStaffPin).toHaveBeenCalledTimes(1)
    expect(vi.mocked(verifyStaffPin).mock.calls[0]?.[1].pin).toBe('482719')

    typeDigits('73910')
    expect(submits()).toBe(1)
    typeDigits('5')
    await vi.waitFor(() => expect(verifyStaffPin).toHaveBeenCalledTimes(2), SLOW)
    expect(vi.mocked(verifyStaffPin).mock.calls[1]?.[1].pin).toBe('739105')
  })

  it('shows a message and does not retry by itself when verification throws', async () => {
    vi.mocked(verifyStaffPin).mockRejectedValue(new Error('db closed'))
    render(<LoginRouteScreen tenant="acme" bootResult={bootResult} />)

    typeDigits('482719')
    expect((await screen.findByRole('alert', {}, SLOW)).textContent).toContain('Unable to verify')
    expect(verifyStaffPin).toHaveBeenCalledTimes(1)
  })

  it('names the shift owner on the lock screen only when it is someone else', () => {
    loginState.openShiftOwner = { userId: 'u2', name: 'Juan' }
    render(<LoginRouteScreen tenant="acme" bootResult={bootResult} />)
    expect(screen.getByText('Shift opened by Juan')).toBeTruthy()
    cleanup()

    loginState.openShiftOwner = { userId: 'u1', name: 'Dewi' }
    render(<LoginRouteScreen tenant="acme" bootResult={bootResult} />)
    expect(screen.queryByText(/Shift opened by/)).toBeNull()
    loginState.openShiftOwner = null
  })

  it('says that no staff has a PIN yet, and never names the owner on the sign-in form', () => {
    const { staff } = loginState
    loginState.idleLockStaffId = null
    loginState.staff = []
    loginState.openShiftOwner = { userId: 'u2', name: 'Juan' }
    render(<LoginRouteScreen tenant="acme" bootResult={bootResult} />)

    expect(screen.getByText(/staff members with a terminal PIN/)).toBeTruthy()
    expect(screen.queryByText(/Shift opened by/)).toBeNull()

    loginState.idleLockStaffId = 'u1'
    loginState.staff = staff
    loginState.openShiftOwner = null
  })
})
