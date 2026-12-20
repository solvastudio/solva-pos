/**
 * Dexie v6 (BR-FNB-019): adds the `modifier_outlet_block` master store (modifier options that are
 * not offered at this device's outlet). Never mutate once released; add a new version file instead.
 */
export const STORES_V6 = {
  modifier_outlet_block: 'id, modifier_id',
} as const
