import type { TFunction } from 'i18next'

/** Marks a switched-off outlet in pick lists (BR-TNT-006). */
export function outletOptionLabel(
  t: TFunction,
  label: string,
  isActive: boolean | undefined,
): string {
  return isActive === false ? t('admin.settings.outlet.inactiveOption', { name: label }) : label
}
