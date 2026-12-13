import { createFileRoute, Link } from '@tanstack/react-router'
import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { DirtyBlocker } from '~/components/admin/DirtyBlocker'
import { PlatformShell } from '~/components/layout/PlatformShell'
import { Button, Card, Check, CircleAlert, Field, Input, Select } from '~/components/ui'
import { buttonVariants } from '~/components/ui/Button'
import { useFormIssues } from '~/hooks/use-form-issues'
import { validateSlug } from '~/lib/kernel'
import { tenantHref } from '~/lib/tenancy/tenant-href'

interface CreatedTenantSummary {
  tenantId: string
  slug: string
  name: string
  ownerInvite: {
    codeId: string
    code: string
    expiresAt: string
    appUserId: string
  }
}

const ownerEmailSchema = z.string().trim().email().max(254)

/** Element to focus for each field, in the order the fields appear. */
const FIELD_IDS = {
  name: 'tenant-name',
  slug: 'tenant-slug',
  ownerName: 'owner-name',
  ownerEmail: 'owner-email',
  businessType: 'tenant-business-type',
} as const

type FieldName = keyof typeof FIELD_IDS

export const Route = createFileRoute('/platform/tenants/new')({
  component: PlatformNewTenantPage,
})

function PlatformNewTenantPage() {
  const { t } = useTranslation()
  const [operatorEmail, setOperatorEmail] = useState<string | null>(null)
  const [originPrefix, setOriginPrefix] = useState('')
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [ownerDisplayName, setOwnerDisplayName] = useState('')
  const [ownerEmail, setOwnerEmail] = useState('')
  // Empty until the operator chooses; there is deliberately no default type.
  const [businessType, setBusinessType] = useState('')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [created, setCreated] = useState<CreatedTenantSummary | null>(null)

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setOriginPrefix(window.location.origin)
    }
    void fetch('/platform/api/session', { credentials: 'same-origin' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { session?: { email: string } | null } | null) => {
        if (!data?.session) {
          window.location.assign('/platform/login')
          return
        }
        setOperatorEmail(data.session.email)
      })
      .catch(() => window.location.assign('/platform/login'))
  }, [])

  // Same rules as createTenant on the server, so a mistake is shown next to its field.
  const required = (field: string) => t('validation.fieldRequired', { field })
  const slugCheck = validateSlug(slug)
  const errors: Record<FieldName, string | undefined> = {
    name: name.trim() ? undefined : required(t('platform.create.nameLabel')),
    slug: !slug
      ? required(t('platform.create.slugLabel'))
      : slugCheck.ok
        ? undefined
        : t(slugCheck.reason === 'RESERVED' ? 'platform.create.slugReserved' : 'platform.create.slugInvalid'),
    ownerName: ownerDisplayName.trim() ? undefined : required(t('platform.create.ownerNameLabel')),
    ownerEmail: !ownerEmail.trim()
      ? required(t('platform.create.ownerEmailLabel'))
      : ownerEmailSchema.safeParse(ownerEmail).success
        ? undefined
        : t('validation.emailInvalid'),
    businessType: businessType
      ? undefined
      : t('validation.selectRequired', { field: t('platform.create.businessTypeLabel') }),
  }
  const issues = useFormIssues<FieldName>(
    (Object.keys(FIELD_IDS) as FieldName[])
      .filter((field) => errors[field])
      .map((field) => ({ field, focusId: FIELD_IDS[field] })),
  )
  const shownError = (field: FieldName) => (issues.has(field) ? errors[field] : undefined)
  const dirty = !created && Boolean(name || slug || ownerDisplayName || ownerEmail || businessType)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!issues.guard()) return
    setErrorMessage(null)
    setSubmitting(true)

    try {
      const response = await fetch('/platform/api/tenants', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          slug,
          ownerDisplayName,
          ownerEmail,
          businessType,
        }),
      })

      if (response.status === 401) {
        window.location.assign('/platform/login')
        return
      }

      if (!response.ok) {
        setErrorMessage(t('platform.create.failed'))
        return
      }

      const payload = (await response.json()) as CreatedTenantSummary
      setCreated(payload)
    } catch {
      setErrorMessage(t('platform.create.failed'))
    } finally {
      setSubmitting(false)
    }
  }

  const normalizedSlug = slug.trim().toLowerCase()
  const adminUrlPreview = `${originPrefix}${tenantHref(normalizedSlug || 'slug', '/admin')}`

  return (
    <PlatformShell operatorEmail={operatorEmail} activeSection="create">
      <DirtyBlocker dirty={dirty} />
      <div className="max-w-dialog-lg">
        <Link
          to="/platform"
          className="text-body-sm font-medium text-ink-soft hover:text-ink hover:underline"
        >
          {t('platform.detail.backToList')}
        </Link>
        <h1 className="mt-2 text-h1 font-semibold text-ink">{t('platform.create.title')}</h1>

        {created ? (
          <Card className="mt-6 p-6">
            <div className="flex items-start gap-2 text-success-ink">
              <Check className="mt-1 size-5 shrink-0" aria-hidden="true" />
              <div>
                <h2 className="text-title font-semibold text-ink">
                  {t('platform.create.createdTitle')}
                </h2>
                <p className="mt-1 text-body-sm text-ink-soft">
                  {t('platform.create.createdDesc')}
                </p>
              </div>
            </div>

            <dl className="mt-5 flex flex-col gap-3 rounded-control border border-line bg-surface-subtle p-4">
              <div>
                <dt className="text-caption text-ink-muted">
                  {t('platform.create.inviteUrlLabel')}
                </dt>
                <dd className="mt-0.5 font-mono text-body-sm text-ink">
                  {`${originPrefix}${tenantHref(created.slug, '/join')}`}
                </dd>
              </div>
              <div>
                <dt className="text-caption text-ink-muted">
                  {t('platform.create.inviteCodeLabel')}
                </dt>
                <dd className="mt-0.5 font-mono text-h2 font-bold text-ink">
                  {created.ownerInvite.code}
                </dd>
              </div>
            </dl>

            <div className="mt-5">
              <Link
                to="/platform/tenants/$tenantId"
                params={{ tenantId: created.tenantId }}
                className="inline-flex h-control-lg items-center justify-center rounded-control bg-action px-5 text-button-lg font-semibold text-on-action hover:bg-action-hover"
              >
                {t('platform.create.viewTenant')}
              </Link>
            </div>
          </Card>
        ) : (
          <Card className="mt-6 p-6">
            <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-4" noValidate>
              {errorMessage ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-control border border-danger-line bg-danger-soft px-3.5 py-2.5 text-body-sm text-danger-ink"
                >
                  <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>{errorMessage}</span>
                </div>
              ) : null}

              <Field
                label={t('platform.create.nameLabel')}
                hint={t('platform.create.nameHint')}
                htmlFor="tenant-name"
                error={shownError('name')}
              >
                <Input
                  id="tenant-name"
                  invalid={issues.has('name')}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={submitting}
                  maxLength={40}
                  required
                />
              </Field>

              <Field
                label={t('platform.create.slugLabel')}
                hint={t('platform.create.slugHint')}
                htmlFor="tenant-slug"
                error={shownError('slug')}
              >
                <Input
                  id="tenant-slug"
                  invalid={issues.has('slug')}
                  className="font-mono"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  disabled={submitting}
                  maxLength={30}
                  required
                />
              </Field>

              <div className="rounded-control border border-line bg-surface-subtle px-3.5 py-2.5">
                <p className="text-caption text-ink-muted">{t('platform.create.urlPreviewLabel')}</p>
                <p className="mt-0.5 truncate font-mono text-body-sm text-ink">{adminUrlPreview}</p>
              </div>

              <Field label={t('platform.create.ownerNameLabel')} htmlFor="owner-name"
                error={shownError('ownerName')}>
                <Input
                  id="owner-name"
                  invalid={issues.has('ownerName')}
                  value={ownerDisplayName}
                  onChange={(e) => setOwnerDisplayName(e.target.value)}
                  disabled={submitting}
                  maxLength={80}
                  required
                />
              </Field>

              <Field label={t('platform.create.ownerEmailLabel')} htmlFor="owner-email"
                error={shownError('ownerEmail')}>
                <Input
                  id="owner-email"
                  invalid={issues.has('ownerEmail')}
                  type="email"
                  value={ownerEmail}
                  onChange={(e) => setOwnerEmail(e.target.value)}
                  disabled={submitting}
                  required
                />
              </Field>

              <Field
                label={t('platform.create.businessTypeLabel')}
                hint={t('platform.create.businessTypeHint')}
                htmlFor="tenant-business-type"
                error={shownError('businessType')}
              >
                <Select
                  id="tenant-business-type"
                  invalid={issues.has('businessType')}
                  value={businessType}
                  onValueChange={setBusinessType}
                  placeholder={t('platform.create.businessTypePlaceholder')}
                  disabled={submitting}
                  options={[
                    { value: 'FNB', label: t('platform.tenants.businessTypeFNB') },
                    { value: 'RETAIL', label: t('platform.tenants.businessTypeRETAIL') },
                    { value: 'BOTH', label: t('platform.tenants.businessTypeBOTH') },
                  ]}
                />
              </Field>

              <div className="mt-2 flex flex-wrap gap-2">
                <Button type="submit" loading={submitting}>
                  {t('platform.create.submit')}
                </Button>
                <Link to="/platform" className={buttonVariants({ variant: 'secondary' })}>
                  {t('common.cancel')}
                </Link>
              </div>
            </form>
          </Card>
        )}
      </div>
    </PlatformShell>
  )
}
