/**
 * v1 -> v2 payload step shared by the server upcaster and the client migrator (AD-29).
 * v1 carried no product type snapshot, so both fields become null; the server resolves them
 * from the current product when it processes the command (BR-CAT-044).
 */
export function liftFinalizeSaleToV2(payload: unknown): unknown {
  const p = payload as { lines: Array<Record<string, unknown>> }
  return {
    ...p,
    lines: p.lines.map((line) => ({ ...line, product_type: null, track_stock: null })),
  }
}

export function liftAppendBillEventsToV2(payload: unknown): unknown {
  const p = payload as { events: Array<{ event_type: string; payload: Record<string, unknown> }> }
  return {
    ...p,
    events: p.events.map((evt) =>
      evt.event_type === 'ITEM_ADDED'
        ? { ...evt, payload: { ...evt.payload, product_type: null, track_stock: null } }
        : evt,
    ),
  }
}

/** Command types whose payload shape did not change in v2. */
export function identityStep(payload: unknown): unknown {
  return payload
}
