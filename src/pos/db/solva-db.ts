import Dexie, { type Table, type Transaction } from 'dexie'
import { tenantDbName } from '../locks/names'
import { fillTypeSnapshots } from './migrations/fill-type-snapshots'
import { migrateOutbox } from './migrations/outbox-migrate'
import { STORES_V1 } from './schema-v1'
import { STORES_V2 } from './schema-v2'
import { STORES_V3 } from './schema-v3'
import { STORES_V4 } from './schema-v4'
import { STORES_V5 } from './schema-v5'
import { STORES_V6 } from './schema-v6'
import { STORES_V7 } from './schema-v7'
import type {
  AssetCacheRecord,
  AppUserRecord,
  BillEventRecord,
  BillItemModifierRecord,
  BillItemRecord,
  BillRecord,
  BillSnapshotRecord,
  CartDraftRecord,
  CashMasterRecord,
  CashMovementRecord,
  CategoryRecord,
  CreditNoteLineRecord,
  CreditNoteRecord,
  CreditNoteRefundRecord,
  DeviceLogRow,
  FeatureFlagRecord,
  FnbTableRecord,
  IdRecord,
  ItemOutletAvailabilityRecord,
  LegalEntityRecord,
  LocalCounterRow,
  MetaRow,
  ModifierGroupProductRecord,
  ModifierGroupRecord,
  ModifierRecord,
  ModifierOutletBlockRecord,
  OutboxCommandRow,
  OutletReceiptSettingRecord,
  OutletRecord,
  PaymentMethodRecord,
  PriceEntryRecord,
  PrintJobRecord,
  ProductRecord,
  PullStageRow,
  RegisterInvoicePrefixRecord,
  RolePermissionRecord,
  RoleRecord,
  SaleLineRecord,
  SalePaymentRecord,
  SaleRecord,
  ShiftRecord,
  SkuRecord,
  SkuUomBarcodeRecord,
  SkuUomRecord,
  StaffPinRecord,
  StaffPinStateRecord,
  StockSnapshotRecord,
  TaxRateHistoryRecord,
  UnknownBarcodeLocalRecord,
  UomRecord,
  UserOutletRecord,
} from './types'

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value)
}

export class SolvaDb extends Dexie {
  readonly tenantId: string

  meta!: Table<MetaRow, string>

  // Master stores
  legal_entity!: Table<LegalEntityRecord, string>
  outlet!: Table<OutletRecord, string>
  tax_rate_history!: Table<TaxRateHistoryRecord, string>
  register_invoice_prefix!: Table<RegisterInvoicePrefixRecord, string>
  outlet_receipt_setting!: Table<OutletReceiptSettingRecord, string>
  cash_master!: Table<CashMasterRecord, string>
  payment_method!: Table<PaymentMethodRecord, string>
  feature_flag!: Table<FeatureFlagRecord, string>
  app_user!: Table<AppUserRecord, string>
  role!: Table<RoleRecord, string>
  role_permission!: Table<RolePermissionRecord, string>
  user_outlet!: Table<UserOutletRecord, string>
  staff_pin!: Table<StaffPinRecord, string>
  category!: Table<CategoryRecord, string>
  uom!: Table<UomRecord, string>
  product!: Table<ProductRecord, string>
  sku!: Table<SkuRecord, string>
  sku_uom!: Table<SkuUomRecord, string>
  sku_uom_barcode!: Table<SkuUomBarcodeRecord, string>
  price_entry!: Table<PriceEntryRecord, string>
  item_outlet_availability!: Table<ItemOutletAvailabilityRecord, string>
  modifier_group!: Table<ModifierGroupRecord, string>
  modifier_group_product!: Table<ModifierGroupProductRecord, string>
  modifier!: Table<ModifierRecord, string>
  modifier_outlet_block!: Table<ModifierOutletBlockRecord, string>
  fnb_table!: Table<FnbTableRecord, string>

  // Transaction stores
  sale!: Table<SaleRecord, string>
  sale_line!: Table<SaleLineRecord, string>
  sale_line_modifier!: Table<IdRecord, string>
  sale_payment!: Table<SalePaymentRecord, string>
  credit_note!: Table<CreditNoteRecord, string>
  credit_note_line!: Table<CreditNoteLineRecord, string>
  credit_note_refund!: Table<CreditNoteRefundRecord, string>
  shift!: Table<ShiftRecord, string>
  cash_movement!: Table<CashMovementRecord, string>
  bill!: Table<BillRecord, string>
  bill_item!: Table<BillItemRecord, string>
  bill_item_modifier!: Table<BillItemModifierRecord, string>
  bill_event!: Table<BillEventRecord, string>
  staff_pin_state!: Table<StaffPinStateRecord, [string, string]>

  // Infrastructure stores
  outbox_command!: Table<OutboxCommandRow, string>
  local_counter!: Table<LocalCounterRow, string>
  print_job!: Table<PrintJobRecord, string>
  device_log!: Table<DeviceLogRow, number>
  stock_snapshot!: Table<StockSnapshotRecord, string>
  bill_snapshot!: Table<BillSnapshotRecord, string>
  cart_draft!: Table<CartDraftRecord, string>
  asset_cache!: Table<AssetCacheRecord, string>
  pull_stage!: Table<PullStageRow, number>
  unknown_barcode_local!: Table<UnknownBarcodeLocalRecord, string>

  constructor(tenantId: string, onBlocked?: (tenantId: string) => void) {
    if (!isUuid(tenantId)) {
      throw new Error(`SolvaDb requires a valid tenant UUID, got: ${tenantId}`)
    }
    super(tenantDbName(tenantId), { chromeTransactionDurability: 'strict' })
    this.tenantId = tenantId
    this.version(1).stores(STORES_V1)
    this.registerUpgradeHooks()

    this.on('versionchange', () => {
      this.close()
      openDbPromises.delete(tenantId)
      if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
        window.dispatchEvent(new CustomEvent('solva:db-versionchange', { detail: { tenantId } }))
      }
    })

    this.on('blocked', () => {
      onBlocked?.(tenantId)
    })
  }

  /**
   * Declares every Dexie version after v1. Each upgrade runs `runUpgrade` inside the
   * Dexie upgrade transaction so pending outbox commands are migrated atomically.
   * Tests that need a pure v1 database override this method with an empty body.
   */
  protected registerUpgradeHooks(): void {
    this.version(2)
      .stores(STORES_V2)
      .upgrade((tx) => this.runUpgrade(tx, 1, 2))
    this.version(3)
      .stores(STORES_V3)
      .upgrade(async (tx) => {
        await this.runUpgrade(tx, 2, 3)
        await resetMasterPullCursor(tx)
      })
    this.version(4)
      .stores(STORES_V4)
      .upgrade(async (tx) => {
        await this.runUpgrade(tx, 3, 4)
        await fillTypeSnapshots(tx)
        await resetMasterPullCursor(tx)
      })
    this.version(5)
      .stores(STORES_V5)
      .upgrade(async (tx) => {
        await this.runUpgrade(tx, 4, 5)
        await resetMasterPullCursor(tx)
      })
    this.version(6)
      .stores(STORES_V6)
      .upgrade(async (tx) => {
        await this.runUpgrade(tx, 5, 6)
        await resetMasterPullCursor(tx)
      })
    this.version(7)
      .stores(STORES_V7)
      .upgrade(async (tx) => {
        await this.runUpgrade(tx, 6, 7)
        await resetMasterPullCursor(tx)
      })
  }

  protected async runUpgrade(tx: Transaction, fromVersion: number, toVersion: number): Promise<void> {
    // Keep migrateOutbox statically imported: dynamic import() yields out of the IDB versionchange transaction.
    await migrateOutbox(tx, fromVersion, toVersion)
    const metaTable = tx.table('meta')
    await metaTable.put({ key: 'dexie_version', value: toVersion })
  }
}

/**
 * v3 moves barcodes into their own store: forget the pull position so every master
 * row (including sku_uom_barcode) is pulled again. Outbox and local sales are untouched.
 * v4 reuses it so `product.is_sellable` (BR-CAT-046) is pulled for every product.
 * v5 reuses it so category/product tax codes (BR-TAX-013) are pulled for every row.
 */
async function resetMasterPullCursor(tx: Transaction): Promise<void> {
  const meta = tx.table('meta')
  if (await meta.get('cursor')) {
    await meta.put({ key: 'cursor', value: null })
  }
  if (await meta.get('stage')) {
    await meta.put({ key: 'stage', value: null })
  }
  await tx.table('pull_stage').clear()
}

const openDbPromises = new Map<string, Promise<SolvaDb>>()

/**
 * Returns the single open `SolvaDb` instance for `tenantId` in this tab and
 * ensures `meta.dexie_version` equals the current Dexie version on first open.
 */
export function openTenantDb(
  tenantId: string,
  options?: { onBlocked?: (tenantId: string) => void },
): Promise<SolvaDb> {
  if (!isUuid(tenantId)) {
    return Promise.reject(new Error(`Invalid tenantId UUID: ${tenantId}`))
  }
  const existing = openDbPromises.get(tenantId)
  if (existing) {
    return existing
  }

  const opening = (async () => {
    const db = new SolvaDb(tenantId, options?.onBlocked)
    await db.open()
    await db.transaction('rw', db.meta, async () => {
      const ver = await db.meta.get('dexie_version')
      if (!ver) {
        await db.meta.put({ key: 'dexie_version', value: db.verno })
      }
    })
    return db
  })().catch((err) => {
    openDbPromises.delete(tenantId)
    throw err
  })

  openDbPromises.set(tenantId, opening)
  return opening
}

export function closeTenantDb(tenantId: string): void {
  const pending = openDbPromises.get(tenantId)
  openDbPromises.delete(tenantId)
  if (pending) {
    void pending
      .then((db) => {
        db.close()
      })
      .catch(() => {})
  }
}

export async function deleteTenantDbForTests(tenantId: string): Promise<void> {
  closeTenantDb(tenantId)
  await Dexie.delete(tenantDbName(tenantId))
}
