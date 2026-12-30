import type { FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, CircleAlert, Dialog, Field, Info, Input, Radio, Select, Switch } from '~/components/ui'
import { DeactivationWarning, type DeactivationWarningProps } from '~/components/admin/DeactivationWarning'
import type { OutletTimezoneValue, OutletView, PriceTaxMode, TaxProfile } from '~/modules/identity/shared'

/** Everything the outlet form edits. */
export interface OutletFormValues {
  legalEntityId: string
  code: string
  name: string
  address: string
  phone: string
  timezone: OutletTimezoneValue
  dayCutoffTime: string
  priceTaxMode: PriceTaxMode | ''
  taxProfile: TaxProfile
  isActive: boolean
}

export type OutletFieldId = 'entity' | 'code' | 'name' | 'tz' | 'cutoff' | 'taxMode' | 'taxProfile' | 'address' | 'phone'

/** Element ids of the outlet form fields; the parent also uses them to focus the first invalid field. */
export function outletFieldIds(prefix: string): Record<OutletFieldId, string> {
  return {
    entity: `${prefix}-out-entity`,
    code: `${prefix}-out-code`,
    name: `${prefix}-out-name`,
    tz: `${prefix}-out-tz`,
    cutoff: `${prefix}-out-cutoff`,
    taxMode: `${prefix}-out-tax-mode`,
    taxProfile: `${prefix}-out-tax-profile`,
    address: `${prefix}-out-address`,
    phone: `${prefix}-out-phone`,
  }
}

export interface OutletFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The outlet being edited, or null when a new one is added. */
  editing: OutletView | null
  values: OutletFormValues
  onChange: (patch: Partial<OutletFormValues>) => void
  ids: Record<OutletFieldId, string>
  /** Message under a field once the user tried to save; undefined while it is fine. */
  fieldError: (field: string) => string | undefined
  hasIssue: (field: string) => boolean
  formError: string | null
  /** Time zone or day cut-off differs from the saved outlet. */
  timeSettingsChanged: boolean
  deactivating: boolean
  deactivationCounts: DeactivationWarningProps['counts']
  entityOptions: ReadonlyArray<{ value: string; label: string }>
  tzOptions: ReadonlyArray<{ value: string; label: string }>
  taxProfileOptions: ReadonlyArray<{ value: TaxProfile; label: string }>
  isPkp: (entityId: string) => boolean
  saving: boolean
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}

/** Create/edit dialog of an outlet (BR-TEN). State lives in the parent so it can validate and save. */
export function OutletFormDialog({
  open,
  onOpenChange,
  editing,
  values,
  onChange,
  ids,
  fieldError,
  hasIssue,
  formError,
  timeSettingsChanged,
  deactivating,
  deactivationCounts,
  entityOptions,
  tzOptions,
  taxProfileOptions,
  isPkp,
  saving,
  onSubmit,
}: OutletFormDialogProps) {
  const { t } = useTranslation()
  const { legalEntityId, code, name, address, phone, timezone, dayCutoffTime, priceTaxMode, taxProfile, isActive } = values
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        editing ? t('admin.settings.outlet.editTitle') : t('admin.settings.outlet.createTitle')
      }
      size="lg"
    >
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        {formError ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-control border border-danger-solid bg-danger-soft p-3 text-body-sm text-danger-ink"
          >
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{formError}</span>
          </div>
        ) : null}

        {timeSettingsChanged ? (
          <div className="flex items-start gap-2 rounded-control border border-info-line bg-info-soft p-3 text-body-sm text-info-ink">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{t('admin.settings.outlet.nextTxBanner')}</span>
          </div>
        ) : null}

        {timeSettingsChanged ? (
          <div className="flex items-start gap-2 rounded-control border border-warning-line bg-warning-soft p-3 text-body-sm text-warning-ink">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{t('admin.settings.outlet.timeChangeWarning')}</span>
          </div>
        ) : null}

        <div className="grid gap-4 md:grid-cols-2">
          {!editing ? (
            <Field
              label={t('admin.settings.outlet.legalEntityLabel')}
              htmlFor={ids.entity}
              error={fieldError('legalEntityId')}
            >
              <Select
                id={ids.entity}
                value={legalEntityId}
                onValueChange={(v) => {
                  onChange({
                    legalEntityId: v,
                    ...(taxProfile === 'PPN' && !isPkp(v) ? { taxProfile: 'NONE' as const } : {}),
                  })
                }}
                options={entityOptions}
                placeholder={t('admin.settings.outlet.legalEntityPlaceholder')}
                invalid={hasIssue('legalEntityId')}
                size="md"
              />
            </Field>
          ) : null}

          <Field
            label={t('admin.settings.outlet.codeLabel')}
            htmlFor={ids.code}
            hint={t('admin.settings.outlet.codeHint')}
            error={fieldError('code')}
          >
            <Input
              id={ids.code}
              controlSize="md"
              value={code}
              disabled={Boolean(editing)}
              invalid={hasIssue('code')}
              className="font-mono uppercase"
              onChange={(e) => onChange({ code: e.target.value.toUpperCase() })}
              maxLength={10}
            />
          </Field>

          <Field
            label={t('admin.settings.outlet.nameLabel')}
            htmlFor={ids.name}
            error={fieldError('name')}
          >
            <Input
              id={ids.name}
              controlSize="md"
              value={name}
              invalid={hasIssue('name')}
              onChange={(e) => onChange({ name: e.target.value })}
              maxLength={120}
            />
          </Field>

          <Field label={t('admin.settings.outlet.timezoneLabel')} htmlFor={ids.tz}>
            <Select
              id={ids.tz}
              value={timezone}
              onValueChange={(v) => onChange({ timezone: v as OutletTimezoneValue })}
              options={tzOptions}
              size="md"
            />
          </Field>

          <Field
            label={t('admin.settings.outlet.cutoffLabel')}
            htmlFor={ids.cutoff}
            error={fieldError('dayCutoffTime')}
          >
            <Input
              id={ids.cutoff}
              controlSize="md"
              value={dayCutoffTime}
              invalid={hasIssue('dayCutoffTime')}
              className="font-mono tabular-nums"
              onChange={(e) => onChange({ dayCutoffTime: e.target.value })}
              maxLength={5}
            />
          </Field>

          {!editing ? (
            <>
              <Field
                label={t('admin.settings.outlet.priceTaxModeLabel')}
                htmlFor={ids.taxMode}
                error={fieldError('priceTaxMode')}
              >
                <Radio
                  id={ids.taxMode}
                  invalid={hasIssue('priceTaxMode')}
                  ariaLabel={t('admin.settings.outlet.priceTaxModeLabel')}
                  value={priceTaxMode}
                  onValueChange={(v) => onChange({ priceTaxMode: v as PriceTaxMode })}
                  options={[
                    { value: 'INCLUSIVE', label: t('admin.settings.outlet.priceInclusive') },
                    { value: 'EXCLUSIVE', label: t('admin.settings.outlet.priceExclusive') },
                  ]}
                />
              </Field>

              <Field
                label={t('admin.settings.outlet.taxProfileLabel')}
                htmlFor={ids.taxProfile}
                hint={isPkp(legalEntityId) ? undefined : t('admin.settings.outlet.ppnRequiresPkp')}
              >
                <Select
                  id={ids.taxProfile}
                  value={taxProfile}
                  onValueChange={(v) => onChange({ taxProfile: v as TaxProfile })}
                  options={taxProfileOptions}
                  size="md"
                />
                {isPkp(legalEntityId) && taxProfile === 'NONE' ? (
                  <p className="text-caption text-warning-ink">{t('admin.settings.tax.pkpUntaxedWarning')}</p>
                ) : null}
              </Field>
            </>
          ) : null}

          <Field
            label={t('admin.settings.outlet.addressLabel')}
            htmlFor={ids.address}
            error={fieldError('address')}
          >
            <Input
              id={ids.address}
              controlSize="md"
              value={address}
              invalid={hasIssue('address')}
              onChange={(e) => onChange({ address: e.target.value })}
              maxLength={400}
            />
          </Field>

          <Field
            label={t('admin.settings.outlet.phoneLabel')}
            htmlFor={ids.phone}
            error={fieldError('phone')}
          >
            <Input
              id={ids.phone}
              controlSize="md"
              value={phone}
              invalid={hasIssue('phone')}
              onChange={(e) => onChange({ phone: e.target.value })}
              maxLength={40}
            />
          </Field>
        </div>

        {editing ? (
          <>
            <div className="rounded-control border border-line bg-surface-subtle px-3 py-1">
              <Switch
                label={t('admin.settings.outlet.activeLabel')}
                checked={isActive}
                onCheckedChange={(v) => onChange({ isActive: v })}
              />
            </div>
            {deactivating ? <DeactivationWarning counts={deactivationCounts} /> : null}
          </>
        ) : null}

        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="secondary"
            size="md"
            onClick={() => onOpenChange(false)}
          >
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" size="md" loading={saving}>
            {t('common.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
