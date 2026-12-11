import { afterEach, describe, expect, it } from 'vitest'
import { toMoney } from '~/lib/kernel'
import { setMeta } from './meta.repo'
import { deleteTenantDbForTests, openTenantDb } from '../db/solva-db'
import { addBillItem, getLocalBillWithItems, openBill, setBillDiscount } from './bill.repo'
import { splitBillLocal } from './bill-split.repo'
import type { ResolvedCartItem } from '../domain/cart'

const T1 = '01950000-0000-7000-8000-00000000c301'
const OUT1 = '01950000-0000-7000-8000-000000002301'
const STAFF1 = '01950000-0000-7000-8000-000000003301'
const TABLE1 = '01950000-0000-7000-8000-00000000a301'
const MOD1 = '01950000-0000-7000-8000-00000000f301'

const MENU_ITEM: ResolvedCartItem = {
  skuId: '01950000-0000-7000-8000-00000000e301',
  productId: '01950000-0000-7000-8000-000000004301',
  uomId: '01950000-0000-7000-8000-000000005301',
  skuCode: 'NASGOR',
  itemName: 'Nasi Goreng',
  uomCode: 'pcs',
  conversionFactor: '1',
  taxable: true,
  productType: 'MENU_FNB',
  trackStock: false,
  allowFraction: false,
  price: { kind: 'PRICE', price: toMoney(30000), source: 'DEFAULT' },
}

async function seedPosDb() {
  const db = await openTenantDb(T1)
  await setMeta(db, 'device', {
    device_id: '01950000-0000-7000-8000-00000000d301',
    credential: 'cred-1',
    credential_expires_at: '2027-01-01T00:00:00.000Z',
    tenant_id: T1,
    slug: 'warung',
    register_id: '01950000-0000-7000-8000-000000001301',
    outlet_id: OUT1,
    register_type: 'WAITER',
  })
  await db.outlet.put({
    id: OUT1,
    legal_entity_id: '01950000-0000-7000-8000-00000000b301',
    code: 'OUT1',
    name: 'Outlet 1',
    timezone: 'Asia/Jakarta',
    day_cutoff_time: '00:00:00',
    price_tax_mode: 'EXCLUSIVE',
    tax_profile: 'PB1',
    deleted_at: null,
  })
  await db.fnb_table.put({
    id: TABLE1,
    outlet_id: OUT1,
    area: 'Main',
    code: 'M05',
    capacity: 4,
    is_active: true,
    sort_order: 1,
    deleted_at: null,
  })
  return db
}

afterEach(async () => {
  await deleteTenantDbForTests(T1)
})

describe('pos/data/bill-split.repo', () => {
  it('splits by quantity, sharing nominal discounts between the child bills and copying modifiers', async () => {
    const db = await seedPosDb()
    const opened = await openBill(db, { tableId: TABLE1, staffId: STAFF1 })
    const added = await addBillItem(db, {
      billId: opened.bill.id,
      item: MENU_ITEM,
      isAvailable: true,
      qtyInput: '3',
      modifiers: [{ modifier_id: MOD1, name: 'Sambal', price_delta: toMoney(2000), qty: 1 }],
      staffId: STAFF1,
    })
    // No UI action sets a nominal line discount here, so write it onto the stored item.
    await db.bill_item.update(added.itemId, { discount_type: 'NOMINAL', discount_input: 3000 })
    await setBillDiscount(db, {
      billId: opened.bill.id,
      discount: { type: 'NOMINAL', input: toMoney(9000) },
      staffId: STAFF1,
    })

    const split = await splitBillLocal(db, {
      parentBillId: opened.bill.id,
      splitMode: 'QTY',
      children: [
        { items: [{ sourceBillItemId: added.itemId, lineNo: 1, qty: '1' }] },
        { items: [{ sourceBillItemId: added.itemId, lineNo: 1, qty: '2' }] },
      ],
      staffId: STAFF1,
    })

    expect(split.parent.status).toBe('SPLIT')
    const parent = await getLocalBillWithItems(db, opened.bill.id)
    expect(parent!.items.map((i) => i.status)).toEqual(['MOVED'])

    const children = await Promise.all(split.children.map((c) => getLocalBillWithItems(db, c.id)))
    expect(children.map((c) => c!.bill.bill_ref)).toEqual(['M05-0001-1', 'M05-0001-2'])
    expect(children.map((c) => c!.items[0]!.qty)).toEqual(['1', '2'])
    expect(children.map((c) => c!.items[0]!.discount_input)).toEqual([1000, 2000])
    expect(children.map((c) => c!.bill.bill_discount_input)).toEqual([3000, 6000])
    expect(children.map((c) => c!.items[0]!.modifiers.map((m) => m.name))).toEqual([['Sambal'], ['Sambal']])
    expect((await db.outbox_command.toArray()).at(-1)!.type).toBe('AppendBillEvents')
  })
})
