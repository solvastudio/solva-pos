import '@tanstack/react-start/server-only'
import type { MasterWriter } from '~/modules/sync/public'
import type { TenantTx } from '~/server/db'
import { newIdFrom, type CatalogServiceDeps } from './auth'
import { insertAttributeValueBatch, insertProductAttributeBatch } from './variant.repo'

/** A variant attribute with its ids already generated, ready to be written. */
export interface PreparedAttribute {
  id: string
  name: string
  sortOrder: number
  values: Array<{ id: string; value: string; sortOrder: number }>
}

/** Gives every attribute and value an id and a position; ids are drawn attribute first, then its values. */
export function prepareAttributes(
  attributes: ReadonlyArray<{ name: string; values: readonly string[] }>,
  deps?: CatalogServiceDeps,
): PreparedAttribute[] {
  return attributes.map((attr, attrIdx) => ({
    id: newIdFrom(deps),
    name: attr.name,
    sortOrder: attrIdx,
    values: attr.values.map((value, valIdx) => ({ id: newIdFrom(deps), value, sortOrder: valIdx })),
  }))
}

/** Writes prepared attributes and their values for a product. */
export async function insertPreparedAttributes(
  tx: TenantTx,
  w: MasterWriter,
  productId: string,
  attributes: readonly PreparedAttribute[],
  nowIso: string,
): Promise<void> {
  await insertProductAttributeBatch(
    tx,
    w.tenantId,
    w.actorUserId,
    attributes.map((a) => ({ id: a.id, productId, name: a.name, sortOrder: a.sortOrder, nowIso })),
  )
  await insertAttributeValueBatch(
    tx,
    w.tenantId,
    w.actorUserId,
    attributes.flatMap((a) =>
      a.values.map((v) => ({ id: v.id, attributeId: a.id, value: v.value, sortOrder: v.sortOrder, nowIso })),
    ),
  )
}
