import { describe, expect, it } from 'vitest'
import { grDraftSchema } from '~/lib/contracts/inventory'
import {
  emptyGrCharge,
  emptyGrForm,
  emptyGrLine,
  fromGrDetail,
  previewGrCosts,
  toGrDraftInput,
  toPercentString,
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
      allocMode: 'MANUAL',
      charges: [{ label: 'Kuli', amount: 10000 }],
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
})
