import { useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Button,
  Card,
  Chip,
  DataTable,
  Dialog,
  Field,
  Input,
  Select,
  Switch,
  type DataTableColumn,
} from '~/components/ui'
import type { PaymentMethodView, SavePaymentMethodInput } from '~/modules/identity/shared'
import { AuditHistoryButton } from '../audit/AuditHistoryButton'

// Same rules as the server schema, so invalid input is caught before the request is sent.
const CODE_PATTERN = /^[A-Z0-9_]{2,20}$/
const CODE_MAX_LENGTH = 20
const NAME_MAX_LENGTH = 60
const SORT_ORDER_MAX = 9999

// Quick-add presets. A preset is hidden once its code exists, because codes are unique per tenant.
const QUICK_TEMPLATES = [
  {
    code: 'QRIS',
    name: 'QRIS Static/Dynamic',
    requiresReference: true,
    labelKey: 'admin.settings.paymentMethods.templateQris',
  },
  {
    code: 'TRANSFER',
    name: 'Bank Transfer',
    requiresReference: true,
    labelKey: 'admin.settings.paymentMethods.templateTransfer',
  },
  {
    code: 'CARD',
    name: 'EDC Debit / Credit Card',
    requiresReference: true,
    labelKey: 'admin.settings.paymentMethods.templateCard',
  },
] as const

export interface PaymentMethodsTableProps {
  readonly methods: readonly PaymentMethodView[]
  readonly isPending?: boolean
  /** Resolves to true only when the method was saved; the dialog stays open when it resolves to false. */
  readonly onSaveMethod: (input: SavePaymentMethodInput) => Promise<boolean>
  readonly canViewAudit?: boolean
  readonly canViewAuditSensitive?: boolean
}

export function PaymentMethodsTable({
  methods,
  isPending = false,
  onSaveMethod,
  canViewAudit = false,
  canViewAuditSensitive = false,
}: PaymentMethodsTableProps) {
  const { t } = useTranslation()
  const idPrefix = useId()
  const formId = `${idPrefix}-pm-form`

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingVersion, setEditingVersion] = useState<number | null>(null)
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [kind, setKind] = useState<'CASH' | 'NON_CASH'>('NON_CASH')
  const [requiresReference, setRequiresReference] = useState(false)
  // Kept as text so the field can be emptied while typing; parsed and validated on submit.
  const [sortOrderText, setSortOrderText] = useState('0')
  const [isActive, setIsActive] = useState(true)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  // Synchronous guard: `isPending` only flips after a re-render, so a fast double click could still send twice.
  const submittingRef = useRef(false)

  const activeCashMethod = useMemo(
    () => methods.find((m) => m.kind === 'CASH' && m.isActive) ?? null,
    [methods],
  )
  const isEditingActiveCash = Boolean(editingId && activeCashMethod && activeCashMethod.id === editingId)
  const hasOtherCashMethod = useMemo(
    () => methods.some((m) => m.kind === 'CASH' && m.id !== editingId),
    [editingId, methods],
  )
  // New methods go after the existing ones; an empty list starts at 0 like the seeded data.
  const nextSortOrder = useMemo(() => {
    if (methods.length === 0) return 0
    return Math.min(Math.max(...methods.map((m) => m.sortOrder)) + 1, SORT_ORDER_MAX)
  }, [methods])
  const availableTemplates = QUICK_TEMPLATES.filter(
    (tpl) => !methods.some((m) => m.code === tpl.code),
  )

  const openCreate = (template?: { code: string; name: string; requiresReference: boolean }) => {
    setEditingId(null)
    setEditingVersion(null)
    setCode(template?.code ?? '')
    setName(template?.name ?? '')
    setKind('NON_CASH')
    setRequiresReference(template?.requiresReference ?? false)
    setSortOrderText(String(nextSortOrder))
    setIsActive(true)
    setFieldErrors({})
    setDialogOpen(true)
  }

  const openEdit = (row: PaymentMethodView) => {
    setEditingId(row.id)
    setEditingVersion(row.version)
    setCode(row.code)
    setName(row.name)
    setKind(row.kind)
    setRequiresReference(row.requiresReference)
    setSortOrderText(String(row.sortOrder))
    setIsActive(row.isActive)
    setFieldErrors({})
    setDialogOpen(true)
  }

  const columns: readonly DataTableColumn<PaymentMethodView>[] = [
    {
      id: 'code',
      header: t('admin.settings.paymentMethods.colCode'),
      cell: (row) => <span className="font-mono text-body-sm font-medium text-ink">{row.code}</span>,
    },
    {
      id: 'name',
      header: t('admin.settings.paymentMethods.colName'),
      cell: (row) => <span className="text-body-sm text-ink">{row.name}</span>,
    },
    {
      id: 'kind',
      header: t('admin.settings.paymentMethods.colKind'),
      cell: (row) => (
        <span className="text-body-sm text-ink">
          {row.kind === 'CASH'
            ? t('admin.settings.paymentMethods.kindCASH')
            : t('admin.settings.paymentMethods.kindNON_CASH')}
        </span>
      ),
    },
    {
      id: 'requiresReference',
      header: t('admin.settings.paymentMethods.colRef'),
      cell: (row) => (
        <span className="text-body-sm text-ink">
          {row.requiresReference
            ? t('admin.settings.paymentMethods.refYes')
            : t('admin.settings.paymentMethods.refNo')}
        </span>
      ),
    },
    {
      id: 'status',
      header: t('admin.settings.paymentMethods.colActive'),
      cell: (row) => (
        <Chip
          status={row.isActive ? 'active' : 'inactive'}
          label={
            row.isActive
              ? t('admin.settings.paymentMethods.activeYes')
              : t('admin.settings.paymentMethods.activeNo')
          }
          size="sm"
        />
      ),
    },
    {
      id: 'actions',
      header: t('admin.settings.paymentMethods.colAction'),
      align: 'right',
      cell: (row) => (
        <div className="inline-flex items-center gap-1">
          <Button size="sm" variant="secondary" onClick={() => openEdit(row)}>
            {t('admin.settings.paymentMethods.editButton')}
          </Button>
          {canViewAudit ? (
            <AuditHistoryButton
              entityType="payment_method"
              entityId={row.id}
              canViewSensitive={canViewAuditSensitive}
            />
          ) : null}
        </div>
      ),
    },
  ]

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submittingRef.current || isPending) return

    const trimmedCode = code.trim().toUpperCase()
    const trimmedName = name.trim()
    const sortOrderValue = Number(sortOrderText)

    const nextErrors: Record<string, string> = {}
    if (!trimmedCode) {
      nextErrors.code = t('validation.fieldRequired', {
        field: t('admin.settings.paymentMethods.codeLabel'),
      })
    } else if (!CODE_PATTERN.test(trimmedCode)) {
      nextErrors.code = t('admin.settings.paymentMethods.errCodeFormat')
    }
    if (!trimmedName) {
      nextErrors.name = t('validation.fieldRequired', {
        field: t('admin.settings.paymentMethods.nameLabel'),
      })
    }
    if (
      sortOrderText.trim() === '' ||
      !Number.isInteger(sortOrderValue) ||
      sortOrderValue < 0 ||
      sortOrderValue > SORT_ORDER_MAX
    ) {
      nextErrors.sortOrder = t('admin.settings.paymentMethods.errSortOrder')
    }
    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors)
      return
    }
    setFieldErrors({})

    submittingRef.current = true
    try {
      const saved = await onSaveMethod({
        ...(editingId !== null && editingVersion !== null
          ? { id: editingId, expectedVersion: editingVersion }
          : {}),
        code: trimmedCode,
        name: trimmedName,
        kind,
        requiresReference,
        sortOrder: sortOrderValue,
        isActive,
      })
      if (saved) setDialogOpen(false)
    } finally {
      submittingRef.current = false
    }
  }

  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-h2 font-semibold text-ink">
            {t('admin.settings.paymentMethods.sectionTitle')}
          </h2>
          <p className="text-caption text-ink-soft">
            {t('admin.settings.paymentMethods.singleCashRule')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {availableTemplates.map((tpl) => (
            <Button key={tpl.code} size="sm" variant="ghost" onClick={() => openCreate(tpl)}>
              {t(tpl.labelKey)}
            </Button>
          ))}
          <Button size="sm" variant="primary" onClick={() => openCreate()}>
            {t('admin.settings.paymentMethods.addButton')}
          </Button>
        </div>
      </div>

      <DataTable
        caption={t('admin.settings.paymentMethods.sectionTitle')}
        columns={columns}
        rows={methods}
        getRowKey={(r) => r.id}
        emptyTitle={t('admin.settings.paymentMethods.emptyTitle')}
      />

      <Dialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        title={
          editingId
            ? t('admin.settings.paymentMethods.dialogEditTitle')
            : t('admin.settings.paymentMethods.dialogCreateTitle')
        }
        onOpenAutoFocus={(event) => {
          // Skip the close button: the code is fixed when editing, so the name is the first editable field then.
          event.preventDefault()
          document
            .getElementById(`${idPrefix}-${editingId === null ? 'pm-code' : 'pm-name'}`)
            ?.focus()
        }}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDialogOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form={formId} variant="primary" loading={isPending}>
              {t('admin.settings.paymentMethods.saveButton')}
            </Button>
          </>
        }
      >
        <form
          id={formId}
          onSubmit={(e) => void handleSubmit(e)}
          noValidate
          className="flex flex-col gap-4"
        >
          <Field
            label={t('admin.settings.paymentMethods.codeLabel')}
            htmlFor={`${idPrefix}-pm-code`}
            error={fieldErrors.code}
            hint={editingId !== null ? t('admin.settings.paymentMethods.codeLockedHint') : undefined}
          >
            <Input
              id={`${idPrefix}-pm-code`}
              value={code}
              maxLength={CODE_MAX_LENGTH}
              invalid={Boolean(fieldErrors.code)}
              onChange={(e) => {
                setCode(e.target.value.toUpperCase())
                setFieldErrors((prev) => (prev.code ? { ...prev, code: '' } : prev))
              }}
              disabled={editingId !== null}
            />
          </Field>

          <Field
            label={t('admin.settings.paymentMethods.nameLabel')}
            htmlFor={`${idPrefix}-pm-name`}
            error={fieldErrors.name}
          >
            <Input
              id={`${idPrefix}-pm-name`}
              value={name}
              maxLength={NAME_MAX_LENGTH}
              invalid={Boolean(fieldErrors.name)}
              onChange={(e) => {
                setName(e.target.value)
                setFieldErrors((prev) => (prev.name ? { ...prev, name: '' } : prev))
              }}
            />
          </Field>

          <Field
            label={t('admin.settings.paymentMethods.kindLabel')}
            htmlFor={`${idPrefix}-pm-kind`}
          >
            <Select
              id={`${idPrefix}-pm-kind`}
              value={kind}
              onValueChange={(v) => setKind(v as 'CASH' | 'NON_CASH')}
              disabled={isEditingActiveCash}
              options={[
                { value: 'NON_CASH', label: t('admin.settings.paymentMethods.kindNON_CASH') },
                ...(!hasOtherCashMethod || kind === 'CASH'
                  ? [{ value: 'CASH', label: t('admin.settings.paymentMethods.kindCASH') }]
                  : []),
              ]}
            />
          </Field>

          <Field
            label={t('admin.settings.paymentMethods.sortOrderLabel')}
            htmlFor={`${idPrefix}-pm-sort`}
            error={fieldErrors.sortOrder}
          >
            <Input
              id={`${idPrefix}-pm-sort`}
              type="number"
              inputMode="numeric"
              min={0}
              max={SORT_ORDER_MAX}
              step={1}
              value={sortOrderText}
              invalid={Boolean(fieldErrors.sortOrder)}
              onChange={(e) => {
                setSortOrderText(e.target.value)
                setFieldErrors((prev) => (prev.sortOrder ? { ...prev, sortOrder: '' } : prev))
              }}
            />
          </Field>

          <div className="flex flex-wrap items-center gap-6 pt-2">
            <Switch
              id={`${idPrefix}-pm-ref`}
              checked={requiresReference}
              onCheckedChange={setRequiresReference}
              label={t('admin.settings.paymentMethods.requiresRefLabel')}
            />
            <Switch
              id={`${idPrefix}-pm-active`}
              checked={isActive}
              onCheckedChange={setIsActive}
              disabled={isEditingActiveCash}
              label={t('admin.settings.paymentMethods.isActiveLabel')}
            />
          </div>
        </form>
      </Dialog>
    </Card>
  )
}
