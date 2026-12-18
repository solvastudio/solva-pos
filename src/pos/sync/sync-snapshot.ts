import { APP_VERSION } from '~/lib/app-version'
import { SCHEMA_VERSION } from '~/lib/contracts'
import type { getMeta } from '../data/meta.repo'
import type { DeviceState } from '../session/device-state'
import { evaluateRelease } from './release-state'
import type { SyncState } from './sync-state'

type SyncFlagsMeta = Awaited<ReturnType<typeof getMeta<'sync_flags'>>>
type MinSupportedMeta = Awaited<ReturnType<typeof getMeta<'min_supported'>>>

/** Banner fields of the sync state that follow from the device state and the stored release rules. */
export type SyncBanners = Pick<SyncState, 'device' | 'leaseHoursLeft' | 'update' | 'serverBehind'>

/** Pure: turns the device state, sync flags and minimum-supported rules into what the banners show. */
export function deriveSyncBanners(input: {
  devState: DeviceState
  syncFlags: SyncFlagsMeta
  minSupported: MinSupportedMeta
  trustedNowMs: number
}): SyncBanners {
  const { devState, syncFlags, minSupported, trustedNowMs } = input

  let device: SyncState['device'] = 'OK'
  let leaseHoursLeft: number | undefined
  if (devState.kind === 'LEASE_WARNING') {
    device = 'LEASE_WARNING'
    leaseHoursLeft = devState.hoursLeft
  } else if (
    devState.kind === 'LOCKED_LEASE' ||
    devState.kind === 'LOCKED_CLOCK' ||
    devState.kind === 'REVOKED' ||
    devState.kind === 'CREDENTIAL_EXPIRED' ||
    devState.kind === 'TENANT_SUSPENDED' ||
    devState.kind === 'UNKNOWN_DEVICE'
  ) {
    device = 'LOCKED'
  }

  const release = minSupported
    ? evaluateRelease(
        {
          latest: minSupported.latest ?? minSupported.app_version,
          min_supported_app_version: minSupported.app_version,
          min_supported_schema_version: minSupported.schema_version,
          is_mandatory: minSupported.is_mandatory,
          accept_previous_until: minSupported.accept_previous_until ?? null,
          max_schema_version: minSupported.max_schema_version ?? minSupported.schema_version,
        },
        { appVersion: APP_VERSION, schemaVersion: SCHEMA_VERSION },
        trustedNowMs,
      )
    : 'UP_TO_DATE'

  const update: SyncState['update'] =
    syncFlags?.update_required || release === 'REQUIRED'
      ? 'REQUIRED'
      : release === 'HARD'
        ? 'PENDING_APPLY'
        : release === 'SOFT'
          ? 'AVAILABLE'
          : 'NONE'

  return {
    device,
    leaseHoursLeft,
    update,
    serverBehind: Boolean(syncFlags?.server_behind) || release === 'SERVER_BEHIND',
  }
}
