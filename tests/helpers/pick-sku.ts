import { screen, waitFor, within } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import { expect } from 'vitest'

/**
 * Opens the SKU picker from `trigger` and clicks the row with `productName` (single mode picks and closes).
 * `dialogName` is the picker's title (e.g. "Change item"); naming it keeps this working when another dialog
 * stays open underneath.
 */
export async function pickSkuSingle(
  user: UserEvent,
  trigger: HTMLElement,
  productName: string,
  dialogName: string,
): Promise<void> {
  await user.click(trigger)
  const dialog = await screen.findByRole('dialog', { name: dialogName })
  await user.click(await within(dialog).findByText(productName))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: dialogName })).toBeNull())
}

/** Opens the picker from `trigger`, ticks every product in `productNames`, and confirms with "Add (n)". */
export async function pickSkusMulti(
  user: UserEvent,
  trigger: HTMLElement,
  productNames: readonly string[],
  dialogName: string,
): Promise<void> {
  await user.click(trigger)
  const dialog = await screen.findByRole('dialog', { name: dialogName })
  for (const name of productNames) {
    await user.click(await within(dialog).findByText(name))
  }
  await user.click(within(dialog).getByRole('button', { name: `Add (${productNames.length})` }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: dialogName })).toBeNull())
}
