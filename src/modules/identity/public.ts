export {
  __clearTenantCacheForTests,
  resolveTenantBySlug,
  type ResolveTenantDeps,
  type TenantResolution,
} from './server/tenant-resolver.service'
export * as authSchema from './server/auth-schema'
export { platformAuthTables as platformAuthSchema } from './server/platform-auth-schema'
export {
  checkActiveMembership,
  getTenantAuthMetadataById,
  getTenantAuthMetadataBySlug,
  loadMembership,
  resolveLoginAuditSubject,
  setAppUserPreferredLocale,
  type LoadedMembership,
  type LoginAuditSubject,
  type TenantAuthMetadata,
} from './server/membership.service'
export type { IdentityAuthActor, IdentityServiceDeps } from './server/code-crypto'
export {
  cancelInvite,
  createInvite,
  listPendingInvites,
  reissueInvite,
  type CreateInviteInput,
  type CreateInviteResult,
  type PendingInviteItem,
  type ReissueInviteResult,
} from './server/invite.service'
export { issueResetCode, type IssueResetCodeResult } from './server/reset.service'
export { removeMember } from './server/member.service'
export {
  redeemInvite,
  redeemReset,
  type RedeemDeps,
  type RedeemInput,
  type RedeemResult,
} from './server/redeem.service'
export { purgeMemberCodes, type PurgeMemberCodesResult } from './server/member-cleanup'
export {
  ensureOwnerHasAllPermissions,
  ensureOwnerHasAllPermissionsForTenant,
  type OwnerPermissionBackfillDeps,
  type OwnerPermissionBackfillResult,
} from './server/owner-permission-backfill'
export {
  BusinessTypeChangeBlockedError,
  createTenant,
  listTenants,
  renameTenant,
  setTenantBusinessType,
  setTenantStatus,
  validateTenantDisplayName,
  type BusinessTypeBlockReasons,
  type BusinessTypeChangePorts,
  type CreateTenantDeps,
  type CreateTenantInput,
  type CreateTenantResult,
  type PlatformOperatorActor,
} from './server/tenant.service'
export { assertTenantAllowsFnb } from './server/business-type.service'
export { findTenantBusinessType } from './server/tenant.repo'
export type {
  PlatformTenantSummaryRow,
  TenantDetailRow,
  TenantLifecycleStatus,
  TenantMemberOverviewRow,
} from './server/tenant.repo'
export {
  cancelOwnerInvite,
  getPlatformTenantView,
  issueResetCodeAsOperator,
  listOwnerInvites,
  reissueOwnerInvite,
  type PlatformTenantView,
} from './server/operator.service'
export {
  __clearOutletCreatedHooksForTests,
  createLegalEntity,
  createOutlet,
  getOutletDeactivationImpact,
  listLegalEntities,
  listOutletOptions,
  listOutlets,
  registerOutletCreatedHook,
  updateLegalEntity,
  updateOutlet,
  type OutletCreatedHook,
  type OutletDeactivationImpact,
  type OutletOptionView,
} from './server/org.service'
export {
  assertOutletActive,
  getOutletTimezone,
  getUnitInactivity,
  listOutletsRows,
  tenantHasDualTaxOutlet,
} from './server/outlet.repo'
export {
  changeInvoicePrefix,
  createRegister,
  getRegisterDeactivationImpact,
  listRegisters,
  updateRegister,
  type RegisterDeactivationImpact,
} from './server/register.service'
export {
  changeMemberRoleAndOutlets,
  listMembers,
  type ListMembersFilter,
} from './server/members-admin.service'
export {
  createRole,
  deleteRole,
  duplicateRole,
  listRolesWithPermissions,
  updateRole,
} from './server/role.service'
export { listRoleMembers } from './server/role-members.service'
export {
  __clearDeviceAuthCacheForTests,
  authenticateDevice,
  RateLimitRejectedError,
  type AuthenticateDeviceDeps,
  type DeviceContext,
} from './server/device-auth'
export {
  countActiveDevices,
  createPairingCode,
  enrollDevice,
  EnrollConflictError,
  extendCredentialIfNeeded,
  listDevices,
  revokeDevice,
  type CreatePairingCodeDeps,
  type EnrollConflictReason,
  type EnrollDeviceDeps,
} from './server/device.service'
export {
  touchDeviceStatus,
  type TouchDeviceStatusInput,
} from './server/device-status.service'
export { findFeatureFlagByKey, type FeatureFlagRow } from './server/feature-flag.repo'
export {
  clearFeatureFlag,
  listFeatureFlags,
  setFeatureFlag,
  type FeatureFlagServiceDeps,
  type SetFeatureFlagInput,
} from './server/feature-flag.service'
export { identityFeedSources } from './server/feed'
export {
  findMissingAppUserId,
  findMissingPaymentMethodId,
  findRegisterPrefixForBusinessDate,
  getOutletBusinessDateConfig,
  getOutletLogoMeta,
  getRegisterHandoverTarget,
  getRegisterPendingCommandCount,
  getRegisterSyncSummaries,
  getRegisterRecoveryContext,
  getTaxRateHistory,
  isDeviceActiveInTenant,
  validateSaleIdentityRefs,
} from './server/sales-read.repo'
export {
  invalidateRevokedDeviceAuthCaches,
  revokeDeviceInTx,
} from './server/device.service'
export {
  __clearEnrollmentCounterProviderForTests,
  registerEnrollmentCounterProvider,
  type EnrollmentCounterProvider,
  type EnrollmentInvoiceCounter,
} from './server/enrollment-counters.port'
export {
  __clearOperationActivityPortForTests,
  assertOutletNotInOperation,
  assertTenantNotInOperation,
  registerOperationActivityPort,
  type OperationActivityPort,
} from './server/operation-activity.port'
export {
  __clearCategoryTaxPortForTests,
  registerCategoryTaxPort,
  type CategoryTaxPort,
} from './server/category-tax.port'
export { requireActorAnyPermission, requireActorPermission } from './server/code-crypto'
export { getAppUserDisplayName } from './server/app-user.repo'
export { deletePin, getOwnPinStatus, setOwnPin } from './server/pin.service'
export { reportPinStateCommandHandler } from './server/report-pin-state.command'
export { uploadOutletLogo } from './server/logo.service'
export {
  addTaxRate,
  getOutletFullSettings,
  listPaymentMethods,
  savePaymentMethod,
  updateOutletTaxSettings,
  updateReceiptSetting,
} from './server/settings.service'
