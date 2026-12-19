import { describe, expect, it } from 'vitest'
import { grDraftSchema } from '~/lib/contracts/inventory'
import {
  addPickedGrLines,
  grLinePricePair,
  copyGrToDraft,
  duplicateLineNumbers,
  emptyGrCharge,
  emptyGrForm,
  emptyGrLine,
  fromGrDetail,
  grPpnTriggerKey,
  previewGrCosts,
  suggestGrFormPpn,
  toGrDraftInput,
  toPercentString,
  unitChangePatch,
  type GrDetailLike,
} from './gr-form-state'

const SKUS = [
  { skuId: '00000000-0000-4000-8000-000000000001', baseUomId: '00000000-0000-4000-8000-000000000011', taxable: true },
  { skuId: '00000000-0000-4000-8000-000000000002', baseUomId: '00000000-0000-4000-8000-000000000012', taxable: false },
] as const

const OUTLET_ID = '00000000-0000-4000-8000-000000000021'
const SUPPLIER_ID = '00000000-0000-4000-8000-000000000031'
const DUS_UOM_ID = '00000000-0000-4000-8000-000000000013'

function v55State() {
  const s = emptyGrForm()
  s.outletId = OUTLET_ID
  s.supplierId = SUPPLIER_ID
  s.supplierRef = 'INV-55'
  s.docDiscountKind = 'PERCENT'
  s.docDiscountPct = '5'
  s.charges = [{ ...emptyGrCharge(), label: 'Ongkir', amount: 20000 }]
  s.ppnAmount = 45144
  s.lines = [
    {
      ...emptyGrLine(),
      skuId: SKUS[0].skuId,
      uomId: DUS_UOM_ID,
      uomCode: 'dus',
      qty: '5',
      qtyBonus: '1',
      priceMode: 'UNIT',
      unitCost: 96000,
      discountKind: 'PERCENT',
      discountPct: '10',
      taxable: true,
    },
    {
      ...emptyGrLine(),
      skuId: SKUS[1].skuId,
      uomId: SKUS[1].baseUomId,
      uomCode: 'pcs',
      qty: '10',
      priceMode: 'UNIT',
      unitCost: 15000,
      taxable: false,
    },
  ]
  return s
}

describe('gr-form-state', () => {
  it('normalizes valid percent strings to scale 4 and rejects out-of-range or malformed ones', () => {
    expect(toPercentString('10')).toBe('10.0000')
    expect(toPercentString('10.5')).toBe('10.5000')
    expect(toPercentString('100')).toBe('100.0000')
    expect(toPercentString('0')).toBe('0.0000')
    expect(toPercentString('101')).toBeNull()
    expect(toPercentString('abc')).toBeNull()
    expect(toPercentString('1.23456')).toBeNull()
  })

  it('computes V-55 live preview matching server totals', () => {
    const state = v55State()
    const taxableBySku = new Map(SKUS.map((s) => [s.skuId, s.taxable]))
    const res = previewGrCosts(state, { isPkp: false, taxableBySku })
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.result.invoiceTotal).toBe(618044)
      expect(res.result.totalValue).toBe(618044)
    }
  })

  it('serializes V-55 form state into a valid grDraftSchema payload', () => {
    const payload = toGrDraftInput(v55State(), SKUS)
    const parsed = grDraftSchema.parse(payload)
    expect(parsed.supplierId).toBe(SUPPLIER_ID)
    expect(parsed.docDiscountPct).toBe('5.0000')
    expect(parsed.lines[0]!.qtyBonus).toBe('1')
  })

  it('round-trips a stored detail via fromGrDetail and toGrDraftInput', () => {
    const detail: GrDetailLike = {
      id: '00000000-0000-4000-8000-000000000099',
      outletId: OUTLET_ID,
      supplierId: SUPPLIER_ID,
      supplierRef: null,
      noInvoiceReason: 'Pasar',
      supplierInvoiceDate: '2026-11-20',
      note: 'Catatan',
      docDiscountType: 'NOMINAL',
      docDiscountPct: null,
      docDiscountInput: 5000,
      ppnAmount: 0,
      pricesIncludePpn: false,
      allocMode: 'MANUAL',
      charges: [{ label: 'Kuli', amount: 10000 }],
      lines: [
        {
          skuId: SKUS[0].skuId,
          skuCode: 'SUSU',
          productName: 'Susu UHT',
          uomId: SKUS[0].baseUomId,
          uomCode: 'pcs',
          qty: '4',
          qtyBonus: '0',
          unitCost: null,
          lineValueInput: null,
          lineValue: 80000,
          discountType: 'PERCENT',
          discountPct: '12.5000',
          discountInput: null,
          taxable: true,
          docDiscountAllocInput: null,
          docDiscountAlloc: 5000,
          chargeAlloc: 10000,
        },
      ],
    }
    const hydrated = fromGrDetail(detail)
    const roundTrip = toGrDraftInput(hydrated, SKUS)
    expect(roundTrip).toEqual({
      id: detail.id,
      outletId: OUTLET_ID,
      supplierId: SUPPLIER_ID,
      supplierRef: null,
      noInvoiceReason: 'Pasar',
      supplierInvoiceDate: '2026-11-20',
      note: 'Catatan',
      docDiscountType: 'NOMINAL',
      docDiscountPct: null,
      docDiscountInput: 5000,
      charges: [{ label: 'Kuli', amount: 10000 }],
      ppnAmount: 0,
      pricesIncludePpn: false,
      allocMode: 'MANUAL',
      lines: [
        {
          skuId: SKUS[0].skuId,
          uomId: SKUS[0].baseUomId,
          qty: '4',
          qtyBonus: '0',
          unitCost: null,
          lineValue: 80000,
          discountType: 'PERCENT',
          discountPct: '12.5000',
          discountInput: null,
          taxable: true,
          manualDocDiscountAlloc: 5000,
          manualChargeAlloc: 10000,
        },
      ],
    })
  })

  it('unitChangePatch clears typed unit price and gross value', () => {
    expect(unitChangePatch('u2', 'dus')).toEqual({ uomId: 'u2', uomCode: 'dus', unitCost: null, lineValue: null })
  })

  it('duplicateLineNumbers detects duplicate SKU+unit and ignores blank lines', () => {
    const base = new Map([
      ['sku1', 'uBase'],
      ['sku2', 'u2'],
    ])
    const lines = [
      { key: 'a', skuId: 'sku1', uomId: '' },
      { key: 'b', skuId: 'sku1', uomId: 'uBase' },
      { key: 'c', skuId: 'sku1', uomId: 'uDus' },
      { key: 'd', skuId: 'sku2', uomId: '' },
      { key: 'e', skuId: '', uomId: '' },
    ]
    const dup = duplicateLineNumbers(lines, base)
    expect([...dup.entries()]).toEqual([['b', 1]])
  })

  it('copyGrToDraft clears id, invoice fields, note, PPN, skips inactive SKUs and clears inactive supplier', () => {
    const detail: GrDetailLike = {
      id: '00000000-0000-4000-8000-000000000099',
      outletId: OUTLET_ID,
      supplierId: SUPPLIER_ID,
      supplierRef: 'INV-OLD',
      noInvoiceReason: null,
      supplierInvoiceDate: '2026-11-20',
      note: 'Catatan lama',
      docDiscountType: null,
      docDiscountPct: null,
      docDiscountInput: null,
      ppnAmount: 1100,
      pricesIncludePpn: false,
      allocMode: 'MANUAL',
      charges: [],
      lines: [
        {
          skuId: SKUS[0].skuId,
          skuCode: 'SUSU',
          productName: 'Susu UHT',
          uomId: SKUS[0].baseUomId,
          uomCode: 'pcs',
          qty: '4',
          qtyBonus: '0',
          unitCost: 10000,
          lineValueInput: null,
          lineValue: 40000,
          discountType: null,
          discountPct: null,
          discountInput: null,
          taxable: true,
          docDiscountAllocInput: null,
          docDiscountAlloc: 500,
          chargeAlloc: 200,
        },
        {
          skuId: 'sku-inactive',
          skuCode: 'OLD',
          productName: 'Old Item',
          uomId: SKUS[1].baseUomId,
          uomCode: 'pcs',
          qty: '1',
          qtyBonus: '0',
          unitCost: 5000,
          lineValueInput: null,
          lineValue: 5000,
          discountType: null,
          discountPct: null,
          discountInput: null,
          taxable: false,
          docDiscountAllocInput: null,
          docDiscountAlloc: 100,
          chargeAlloc: 50,
        },
      ],
    }
    const res = copyGrToDraft(detail, {
      activeSkuIds: new Set([SKUS[0].skuId]),
      activeSupplierIds: new Set(['other-sup']),
    })
    expect(res.skippedLines).toBe(1)
    expect(res.supplierCleared).toBe(true)
    expect(res.state.id).toBeNull()
    expect(res.state.supplierId).toBe('')
    expect(res.state.supplierRef).toBe('')
    expect(res.state.supplierInvoiceDate).toBe('')
    expect(res.state.note).toBe('')
    expect(res.state.ppnAmount).toBeNull()
    expect(res.state.allocMode).toBe('AUTO')
    expect(res.state.lines).toHaveLength(1)
    expect(res.state.lines[0]?.manualDocDiscountAlloc).toBeNull()
  })

  it('computes PPN suggestion, trigger key stability, and hydrates typed lineValueInput from detail', () => {
    const taxableBySku = new Map(SKUS.map((s) => [s.skuId, s.taxable]))
    const s = emptyGrForm()
    s.outletId = OUTLET_ID
    s.supplierId = SUPPLIER_ID
    s.pricesIncludePpn = true
    s.lines = [
      {
        ...emptyGrLine(),
        skuId: SKUS[0].skuId,
        uomId: SKUS[0].baseUomId,
        uomCode: 'pcs',
        qty: '10',
        priceMode: 'UNIT',
        unitCost: 11100,
        discountKind: 'PERCENT',
        discountPct: '10',
        taxable: true,
      },
      {
        ...emptyGrLine(),
        skuId: SKUS[1].skuId,
        uomId: SKUS[1].baseUomId,
        uomCode: 'pcs',
        qty: '1',
        priceMode: 'TOTAL',
        lineValue: 75000,
        taxable: false,
      },
    ]

    expect(suggestGrFormPpn(s, { isPkp: true, taxableBySku, rate: '11' })).toBe(9900)
    expect(suggestGrFormPpn({ ...s, pricesIncludePpn: false }, { isPkp: true, taxableBySku, rate: '11' })).toBe(10989)
    expect(suggestGrFormPpn(s, { isPkp: true, taxableBySku, rate: null })).toBeNull()
    expect(
      suggestGrFormPpn(
        { ...s, lines: [{ ...s.lines[0]!, qty: '' }] },
        { isPkp: true, taxableBySku, rate: '11' },
      ),
    ).toBeNull()

    const k0 = grPpnTriggerKey(s, SUPPLIER_ID)
    const kChangedQty = grPpnTriggerKey({ ...s, lines: [{ ...s.lines[0]!, qty: '11' }, s.lines[1]!] }, SUPPLIER_ID)
    const kUnchanged = grPpnTriggerKey(
      {
        ...s,
        note: 'updated',
        supplierRef: 'INV-99',
        charges: [{ ...emptyGrCharge(), label: 'Ongkir', amount: 5000 }],
        ppnAmount: 1234,
      },
      SUPPLIER_ID,
    )
    expect(kChangedQty).not.toBe(k0)
    expect(kUnchanged).toBe(k0)

    const detail: GrDetailLike = {
      id: '00000000-0000-4000-8000-000000000099',
      outletId: OUTLET_ID,
      supplierId: SUPPLIER_ID,
      supplierRef: 'FAK-1',
      noInvoiceReason: null,
      supplierInvoiceDate: null,
      note: null,
      docDiscountType: null,
      docDiscountPct: null,
      docDiscountInput: null,
      ppnAmount: 9900,
      pricesIncludePpn: true,
      allocMode: 'AUTO',
      charges: [],
      lines: [
        {
          skuId: SKUS[0].skuId,
          skuCode: 'SUSU',
          productName: 'Susu UHT',
          uomId: SKUS[0].baseUomId,
          uomCode: 'pcs',
          qty: '1',
          qtyBonus: '0',
          unitCost: null,
          lineValueInput: 111000,
          lineValue: 100000,
          discountType: null,
          discountPct: null,
          discountInput: null,
          taxable: true,
          docDiscountAllocInput: null,
          docDiscountAlloc: 0,
          chargeAlloc: 0,
        },
      ],
    }
    expect(fromGrDetail(detail).lines[0]?.lineValue).toBe(111000)
  })
})

describe('grLinePricePair (DESIGN SCR-A06)', () => {
  it('derives gross from a typed unit price and unit price from a typed gross', () => {
    expect(grLinePricePair({ priceMode: 'UNIT', qty: '2.5', unitCost: 1001, lineValue: null })).toEqual({
      unitCost: 1001,
      lineValue: 2503,
    })
    expect(grLinePricePair({ priceMode: 'TOTAL', qty: '3', unitCost: null, lineValue: 1000 })).toEqual({
      unitCost: 333,
      lineValue: 1000,
    })
  })

  it('leaves the derived value empty while the quantity cannot be used', () => {
    expect(grLinePricePair({ priceMode: 'UNIT', qty: '', unitCost: 1000, lineValue: null }).lineValue).toBeNull()
    expect(grLinePricePair({ priceMode: 'UNIT', qty: 'invalid', unitCost: 1000, lineValue: null }).lineValue).toBeNull()
    expect(grLinePricePair({ priceMode: 'TOTAL', qty: '0', unitCost: null, lineValue: 1000 }).unitCost).toBeNull()
  })

  it('addPickedGrLines fills the empty line first, copies taxable and appends the rest', () => {
    const state = { ...emptyGrForm(), lines: [emptyGrLine(), { ...emptyGrLine(), skuId: 'x', qty: '2' }] }
    const next = addPickedGrLines(state, [
      { skuId: 'a', taxable: false },
      { skuId: 'b', taxable: true },
    ])
    expect(next.lines.map((l) => [l.skuId, l.taxable])).toEqual([
      ['a', false],
      ['x', null],
      ['b', true],
    ])
    expect(next.lines[0]!.key).toBe(state.lines[0]!.key)
  })
})
