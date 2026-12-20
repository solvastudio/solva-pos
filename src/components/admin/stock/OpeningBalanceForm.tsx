import { useMutation } from '@tanstack/react-query'
import { useMemo, useRef, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { downloadReportCsvFile } from '~/components/admin/reports/report-download'
import { TenantLink } from '~/components/layout/TenantLink'
import {
  Button,
  Checkbox,
  Dialog,
  Field,
  FieldError,
  Input,
  Plus,
  QTY_INPUT_INVALID,
  QtyInput,
  Select,
  Trash2,
  useToast,
} from '~/components/ui'
import { parseOpeningCsvFn, postOpeningFn, previewOpeningFn } from '~/functions/inventory/stock-write.fn'
import { StockSkuPicker } from './StockSkuPicker'
import type { SkuPickerOption } from '~/modules/catalog/shared'
import { useLang } from '~/hooks/use-lang'
import { useTranslate } from '~/hooks/use-translate'
import { toCsv } from '~/lib/format/csv'
import { cmpQty, formatMoney, formatQtyText, parseQty, proRate } from '~/lib/kernel'
import { runtimeIdGenerator } from '~/lib/runtime-id'
import type { CsvRowError, OpeningPreview, OpeningPreviewLine } from '~/modules/inventory/public'
import { SkuPickButton } from '~/components/admin/SkuPickButton'
import {
  formatSkuLabel,
  parseMoneyInput,
  unwrapAction,
  useFormIssues,
  useKnownSkus,
  useOutletOptions,
  useStockErrorToast,
  useStockInvalidate,
  type FormIssue,
} from './stock-shared'
import { fillOrAppendLines } from './fill-or-append-lines'

export interface OpeningFormLine {
  key: string
  skuId: string
  uomId: string
  physicalQty: string
  unitPrice: string
  isFree: boolean
}

export function emptyOpeningLine(): OpeningFormLine {
  return { key: runtimeIdGenerator.newId(), skuId: '', uomId: '', physicalQty: '', unitPrice: '', isFree: false }
}

/** Server limit of lines in one opening balance. */
export const OPENING_MAX_LINES = 200

/**
 * Adds one line per picked SKU in its base unit. Empty lines (no SKU, no quantity) are filled first, the
 * rest are appended.
 */
export function addPickedOpeningLines(
  lines: readonly OpeningFormLine[],
  picked: readonly Pick<SkuPickerOption, 'skuId' | 'baseUomId'>[],
): OpeningFormLine[] {
  return fillOrAppendLines(
    lines,
    picked,
    (l) => l.skuId === '' && l.physicalQty === '',
    (l, p) => ({ ...l, skuId: p.skuId, uomId: p.baseUomId }),
    (p) => ({ ...emptyOpeningLine(), skuId: p.skuId, uomId: p.baseUomId }),
  )
}

export function OpeningBalanceForm() {
  const { t } = useTranslation()
  const { locale } = useLang()
  const translate = useTranslate()
  const toast = useToast()
  const showStockError = useStockErrorToast()
  const invalidate = useStockInvalidate()
  const outlets = useOutletOptions()

  // One id per document: a retry or double click posts only once.
  const [docId, setDocId] = useState(() => runtimeIdGenerator.newId())
  const [outletId, setOutletId] = useState('')
  const [lines, setLines] = useState<OpeningFormLine[]>(() => [emptyOpeningLine()])
  const lineSkuIds = useMemo(() => lines.map((l) => l.skuId), [lines])
  const { skus, remember } = useKnownSkus(lineSkuIds)
  const skuById = useMemo(() => new Map(skus.map((s) => [s.skuId, s])), [skus])
  const usedSkuIds = useMemo(() => new Set(lines.flatMap((l) => (l.skuId ? [l.skuId] : []))), [lines])
  const remainingLines = OPENING_MAX_LINES - lines.filter((l) => l.skuId !== '').length
  /** `replaceKey` set = change the item of that line; null = add items. */
  const [pick, setPick] = useState<{ replaceKey: string | null } | null>(null)
  const [preview, setPreview] = useState<OpeningPreview | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const [csvErrors, setCsvErrors] = useState<readonly CsvRowError[]>([])

  const filled = lines.filter((l) => l.skuId !== '')
  const badQty = (l: OpeningFormLine) => l.physicalQty.trim() === '' || l.physicalQty === QTY_INPUT_INVALID
  const firstBadQty = filled.find(badQty)
  const issues: FormIssue<'outlet' | 'lines' | 'qty'>[] = []
  if (outletId === '') issues.push({ field: 'outlet', focusId: 'opening-outlet' })
  if (filled.length === 0) issues.push({ field: 'lines', focusId: `opening-sku-${lines[0]?.key ?? ''}` })
  if (firstBadQty) issues.push({ field: 'qty', focusId: `opening-qty-${firstBadQty.key}` })
  const form = useFormIssues(issues)

  const payload = () => ({
    id: docId,
    outletId,
    lines: filled.map((l) => ({
      skuId: l.skuId,
      uomId: l.uomId,
      physicalQty: l.physicalQty,
      unitPrice: l.isFree ? null : parseMoneyInput(l.unitPrice),
      isFree: l.isFree,
    })),
  })

  // Any edit makes the earlier check outdated.
  const changeLines = (next: (cur: OpeningFormLine[]) => OpeningFormLine[]) => {
    setPreview(null)
    setLines(next)
  }
  const updateLine = (key: string, patch: Partial<OpeningFormLine>) =>
    changeLines((cur) => cur.map((l) => (l.key === key ? { ...l, ...patch } : l)))

  const handlePicked = (picked: SkuPickerOption[]) => {
    remember(picked)
    const replaceKey = pick?.replaceKey ?? null
    if (replaceKey) {
      const only = picked[0]
      if (only) updateLine(replaceKey, { skuId: only.skuId, uomId: only.baseUomId })
      return
    }
    changeLines((cur) => addPickedOpeningLines(cur, picked))
  }

  const previewMut = useMutation({
    mutationFn: async (_openConfirm: boolean) => unwrapAction(await previewOpeningFn({ data: payload() })),
    onSuccess: (res, openConfirm) => {
      setPreview(res)
      if (openConfirm && res.lines.every((l) => l.errorKey === null)) setConfirmOpen(true)
    },
    onError: showStockError,
  })

  const postMut = useMutation({
    mutationFn: async () => unwrapAction(await postOpeningFn({ data: payload() })),
    onSuccess: async (res) => {
      setConfirmOpen(false)
      toast.show({ tone: 'success', message: t('admin.stock.opening.saved', { docNo: res.docNo }) })
      setDocId(runtimeIdGenerator.newId())
      changeLines(() => [emptyOpeningLine()])
      form.reset()
      await invalidate()
    },
    onError: (err) => {
      setConfirmOpen(false)
      showStockError(err)
    },
  })

  const importMut = useMutation({
    mutationFn: async (file: File) => unwrapAction(await parseOpeningCsvFn({ data: { csv: await file.text() } })),
    onSuccess: (res) => {
      setCsvErrors(res.errors)
      // Fill the form only when the whole file is clean, so no row is dropped silently.
      if (res.errors.length > 0 || res.lines.length === 0) return
      changeLines(() =>
        res.lines.map((l) => ({
          key: runtimeIdGenerator.newId(),
          skuId: l.skuId,
          uomId: l.uomId,
          physicalQty: l.physicalQty,
          unitPrice: l.unitPrice === null ? '' : String(l.unitPrice),
          isFree: l.isFree,
        })),
      )
    },
    onError: showStockError,
  })

  const run = (openConfirm: boolean) => {
    if (form.guard()) previewMut.mutate(openConfirm)
  }

  const resultText = (p: OpeningPreviewLine) =>
    t('admin.stock.opening.result', {
      after: formatQtyText(p.physicalQty, locale),
      recorded: formatQtyText(p.recordedQty, locale),
      added: formatQtyText(p.addedQty, locale),
      uom: p.baseUomCode,
    })

  // Warns that older units without a cost will take this price too (BR-STK-052).
  // A rejected line may add nothing, so it has no price per unit to show.
  const oldPriceText = (p: OpeningPreviewLine) =>
    p.errorKey === null && cmpQty(p.oldUnpricedQty, parseQty('0')) > 0
      ? t('admin.stock.opening.oldTakesPrice', {
          qty: formatQtyText(p.oldUnpricedQty, locale),
          uom: p.baseUomCode,
          price: formatMoney(proRate(p.value, parseQty('1'), p.addedQty), locale),
        })
      : null

  const unsynced = preview?.unsyncedDevices ?? []
  const unsyncedText =
    unsynced.length > 0
      ? t('admin.stock.opening.unsynced', { names: unsynced.map((d) => d.name).join(', ') })
      : null

  return (
    <section
      aria-label={t('admin.stock.opening.title')}
      className="flex flex-col gap-5 rounded-card border border-line bg-surface p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <Field
          label={t('admin.stock.colOutlet')}
          htmlFor="opening-outlet"
          className="w-full max-w-sm"
          error={form.has('outlet') ? t('validation.selectRequired', { field: t('admin.stock.colOutlet') }) : undefined}
        >
          <Select
            id="opening-outlet"
            size="md"
            invalid={form.has('outlet')}
            options={[
              { value: '', label: t('admin.stock.chooseOutlet') },
              ...outlets.map((o) => ({ value: o.id, label: o.name || o.code })),
            ]}
            value={outletId}
            onValueChange={(v) => {
              setPreview(null)
              setOutletId(v)
            }}
          />
        </Field>

        {/* The top margin equals the field label height, so the buttons line up with the select. */}
        <div className="mt-6.5 flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            size="md"
            onClick={() =>
              downloadReportCsvFile(
                toCsv([], ['sku', 'satuan', 'stok_fisik', 'harga_modal', 'gratis']),
                'solva-saldo-awal.csv',
              )
            }
          >
            {t('admin.stock.csv.template')}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="md"
            loading={importMut.isPending}
            onClick={() => fileRef.current?.click()}
          >
            {t('admin.stock.csv.import')}
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            aria-label={t('admin.stock.csv.import')}
            className="sr-only"
            tabIndex={-1}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) importMut.mutate(file)
              // Allows picking the same file again after fixing it.
              e.target.value = ''
            }}
          />
        </div>
      </div>
      {csvErrors.length > 0 ? (
        <div className="flex flex-col gap-1">
          {csvErrors.map((e) => (
            <FieldError key={`${e.row}-${e.key}`}>
              {t('admin.stock.csv.rowError', { row: e.row, message: translate(e.key) })}
            </FieldError>
          ))}
        </div>
      ) : null}

      {unsyncedText ? (
        <p role="status" className="rounded-control border border-warning-line bg-warning-soft p-3 text-body-sm text-warning-ink">
          {unsyncedText}
        </p>
      ) : null}

      {lines.map((line) => {
        const sku = skuById.get(line.skuId)
        const checked = preview?.lines[filled.indexOf(line)]
        const qtyError = form.has('qty') && line.skuId !== '' && badQty(line)
        return (
          <div key={line.key} className="flex flex-col gap-3 rounded-control border border-line p-3.5">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
              <Field label={t('admin.stock.opening.item')} htmlFor={`opening-sku-${line.key}`}>
                <SkuPickButton
                  id={`opening-sku-${line.key}`}
                  ariaLabel={t('admin.stock.opening.item')}
                  label={sku ? formatSkuLabel(sku) : null}
                  placeholder={t('admin.skuPicker.pickItem')}
                  invalid={form.has('lines')}
                  onClick={() => setPick({ replaceKey: line.key })}
                />
              </Field>
              <Field label={t('admin.stock.opening.unit')} htmlFor={`opening-uom-${line.key}`}>
                <Select
                  id={`opening-uom-${line.key}`}
                  size="md"
                  disabled={!sku}
                  options={(sku?.uoms ?? []).map((u) => ({ value: u.uomId, label: u.uomCode }))}
                  value={line.uomId}
                  onValueChange={(v) => updateLine(line.key, { uomId: v })}
                />
              </Field>
              <Field
                label={t('admin.stock.opening.physicalQty')}
                htmlFor={`opening-qty-${line.key}`}
                error={qtyError ? t('admin.stock.opening.qtyRequired') : undefined}
              >
                <QtyInput
                  id={`opening-qty-${line.key}`}
                  invalid={qtyError}
                  value={line.physicalQty}
                  onChange={(v) => updateLine(line.key, { physicalQty: v })}
                />
              </Field>
              <Field
                label={t('admin.stock.opening.unitPrice')}
                htmlFor={`opening-price-${line.key}`}
                hint={
                  <Trans
                    t={t}
                    i18nKey="admin.stock.opening.priceHint"
                    components={{
                      // A new tab, because leaving this page would drop the typed rows.
                      attention: (
                        <TenantLink
                          to="/$tenant/admin/attention"
                          search={{ tab: 'costs' }}
                          target="_blank"
                          className="font-medium text-action hover:underline"
                        />
                      ),
                    }}
                  />
                }
              >
                <Input
                  id={`opening-price-${line.key}`}
                  controlSize="md"
                  inputMode="numeric"
                  disabled={line.isFree}
                  value={line.isFree ? '' : line.unitPrice}
                  onChange={(e) => updateLine(line.key, { unitPrice: e.target.value.replace(/[^\d]/g, '') })}
                />
              </Field>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Checkbox
                label={t('admin.stock.opening.isFree')}
                checked={line.isFree}
                onCheckedChange={(v) => updateLine(line.key, { isFree: v })}
              />
              {lines.length > 1 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={t('admin.stock.opening.removeLine')}
                  onClick={() => changeLines((cur) => cur.filter((l) => l.key !== line.key))}
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </Button>
              ) : null}
            </div>
            {checked ? (
              checked.errorKey ? (
                <FieldError>{translate(checked.errorKey, { item: checked.label })}</FieldError>
              ) : (
                <>
                  <p className="text-body-sm text-ink-soft">
                    {resultText(checked)}{' '}
                    {checked.basis === 'UNKNOWN' ? t('admin.stock.opening.valueUnknown') : null}
                    {checked.basis === 'AVERAGE' ? t('admin.stock.opening.valueAverage') : null}
                  </p>
                  {oldPriceText(checked) ? (
                    <p role="status" className="rounded-control border border-warning-line bg-warning-soft p-3 text-body-sm text-warning-ink">
                      {oldPriceText(checked)}
                    </p>
                  ) : null}
                </>
              )
            ) : null}
          </div>
        )
      })}

      {form.has('lines') ? <FieldError>{t('admin.stock.opening.needsLine')}</FieldError> : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            size="md"
            onClick={() => changeLines((cur) => [...cur, emptyOpeningLine()])}
          >
            <Plus className="size-4" aria-hidden="true" />
            {t('admin.stock.opening.addLine')}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="md"
            disabled={remainingLines <= 0}
            onClick={() => setPick({ replaceKey: null })}
          >
            <Plus className="size-4" aria-hidden="true" />
            {t('admin.stock.addItems')}
          </Button>
        </div>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="secondary"
            size="md"
            loading={previewMut.isPending && previewMut.variables === false}
            onClick={() => run(false)}
          >
            {t('admin.stock.opening.check')}
          </Button>
          <Button
            type="button"
            variant="primary"
            size="md"
            loading={previewMut.isPending && previewMut.variables === true}
            onClick={() => run(true)}
          >
            {t('admin.stock.opening.save')}
          </Button>
        </div>
      </div>

      <Dialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t('admin.stock.opening.confirmTitle')}
        description={t('admin.stock.opening.confirmBody')}
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="md" onClick={() => setConfirmOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" size="md" loading={postMut.isPending} onClick={() => postMut.mutate()}>
              {t('admin.stock.opening.save')}
            </Button>
          </div>
        }
      >
        <ul className="flex flex-col gap-2 text-body-sm text-ink">
          {(preview?.lines ?? []).map((p) => (
            <li key={p.skuId}>
              <strong>{p.label}</strong>
              <br />
              {resultText(p)}
              {oldPriceText(p) ? <span className="mt-1 block text-warning-ink">{oldPriceText(p)}</span> : null}
            </li>
          ))}
        </ul>
        {unsyncedText ? <p className="text-body-sm text-danger-ink">{unsyncedText}</p> : null}
      </Dialog>

      <StockSkuPicker
        open={pick !== null}
        onOpenChange={(open) => !open && setPick(null)}
        adding={pick?.replaceKey == null}
        replacingFilled={Boolean(lines.find((l) => l.key === pick?.replaceKey)?.skuId)}
        takenSkuIds={usedSkuIds}
        remainingLines={remainingLines}
        outletId={outletId}
        onConfirm={handlePicked}
      />
    </section>
  )
}
