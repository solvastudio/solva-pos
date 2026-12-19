import { parseQty, toMoney, type CashRoundingUnit } from '~/lib/kernel'
import type { CartLineInput, PaymentInput, SaleCalc, SaleCalcInput } from './types'

export interface SalesCalcVector {
  readonly id: string
  readonly description: string
  readonly input: SaleCalcInput
  readonly expected: Partial<Pick<
    SaleCalc,
    | 'grossTotal'
    | 'lineDiscountTotal'
    | 'billDiscountTotal'
    | 'netSubtotal'
    | 'serviceCharge'
    | 'taxBase'
    | 'taxAmount'
    | 'dpp'
    | 'grandTotal'
  >> & {
    readonly lineGrosses?: readonly number[]
    readonly lineDiscounts?: readonly number[]
    readonly billDiscountAllocs?: readonly number[]
    readonly taxAllocs?: readonly number[]
  }
  readonly settlement?: {
    readonly cashRoundingUnit: CashRoundingUnit
    readonly payments: readonly PaymentInput[]
    readonly expected: {
      readonly rounding: number
      readonly totalDue: number
      readonly changeTotal: number
      readonly applied: readonly number[]
    }
  }
}

export interface SplitCalcVector {
  readonly id: string
  readonly description: string
  readonly mode: 'ITEM' | 'EQUAL'
  readonly input: SaleCalcInput
  readonly itemGroups?: readonly (readonly CartLineInput[])[]
  readonly shareCount?: number
  readonly expectedChildren: readonly Partial<
    Pick<
      SaleCalc,
      | 'netSubtotal'
      | 'serviceCharge'
      | 'taxBase'
      | 'taxAmount'
      | 'dpp'
      | 'grandTotal'
    >
  >[]
}

const V04_LINES: SaleCalcInput['lines'] = [
  {
    lineNo: 1,
    skuId: 'sku-kopi',
    uomId: 'uom-pcs',
    qty: parseQty('2'),
    unitPrice: toMoney(18500),
    taxable: true,
  },
  {
    lineNo: 2,
    skuId: 'sku-gula',
    uomId: 'uom-pcs',
    qty: parseQty('1'),
    unitPrice: toMoney(16000),
    taxable: true,
  },
  {
    lineNo: 3,
    skuId: 'sku-susu',
    uomId: 'uom-pcs',
    qty: parseQty('3'),
    unitPrice: toMoney(17900),
    taxable: true,
    discount: { kind: 'PERCENT', percent: '10.0000' },
  },
]

const V06_LINES: SaleCalcInput['lines'] = [
  {
    lineNo: 1,
    skuId: 'sku-nasgor',
    uomId: 'uom-porsi',
    qty: parseQty('2'),
    unitPrice: toMoney(35000),
    taxable: true,
  },
  {
    lineNo: 2,
    skuId: 'sku-esteh',
    uomId: 'uom-gelas',
    qty: parseQty('2'),
    unitPrice: toMoney(8000),
    taxable: true,
  },
  {
    lineNo: 3,
    skuId: 'sku-ayam',
    uomId: 'uom-porsi',
    qty: parseQty('1'),
    unitPrice: toMoney(44500),
    taxable: true,
  },
]

const V80_LINES: readonly CartLineInput[] = [
  { lineNo: 1, skuId: 'sku-a', uomId: 'uom-pcs', qty: parseQty('1'), unitPrice: toMoney(20000), taxable: true, taxCode: 'PB1' },
  { lineNo: 2, skuId: 'sku-b', uomId: 'uom-pcs', qty: parseQty('1'), unitPrice: toMoney(10000), taxable: true, taxCode: 'PPN' },
  { lineNo: 3, skuId: 'sku-c', uomId: 'uom-pcs', qty: parseQty('1'), unitPrice: toMoney(5000), taxable: false },
]

const V80_CONFIG: SaleCalcInput['config'] = {
  priceTaxMode: 'EXCLUSIVE',
  taxProfile: 'PPN_PB1',
  taxRate: '0',
  ppnRate: '11.0000',
  pb1Rate: '10.0000',
  serviceChargeEnabled: true,
  serviceChargeRate: '5.0000',
  serviceChargeTaxable: true,
}

export const SALES_CALC_VECTORS: readonly SalesCalcVector[] = [
  {
    id: 'V-04',
    description: 'Contoh 1: Exclusive PPN 11%, line discount 10% on Susu, no SC',
    input: {
      lines: V04_LINES,
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PPN',
        taxRate: '11.0000',
        serviceChargeEnabled: false,
        serviceChargeRate: '0.0000',
        serviceChargeTaxable: true,
      },
    },
    expected: {
      lineGrosses: [37000, 16000, 53700],
      lineDiscounts: [0, 0, 5370],
      grossTotal: toMoney(106700),
      lineDiscountTotal: toMoney(5370),
      netSubtotal: toMoney(101330),
      taxBase: toMoney(101330),
      taxAmount: toMoney(11146),
      dpp: toMoney(101330),
      grandTotal: toMoney(112476),
    },
    settlement: {
      cashRoundingUnit: 100,
      payments: [{ methodCode: 'CASH', kind: 'CASH', amount: toMoney(150000) }],
      expected: { rounding: 24, totalDue: 112500, changeTotal: 37500, applied: [112500] },
    },
  },
  {
    id: 'V-05',
    description: 'Contoh 2: Inclusive PPN 11% extracted with ratioRound',
    input: {
      lines: V04_LINES,
      config: {
        priceTaxMode: 'INCLUSIVE',
        taxProfile: 'PPN',
        taxRate: '11.0000',
        serviceChargeEnabled: false,
        serviceChargeRate: '0.0000',
        serviceChargeTaxable: true,
      },
    },
    expected: {
      netSubtotal: toMoney(101330),
      taxBase: toMoney(101330),
      taxAmount: toMoney(10042),
      dpp: toMoney(91288),
      grandTotal: toMoney(101330),
    },
    settlement: {
      cashRoundingUnit: 100,
      payments: [{ methodCode: 'CASH', kind: 'CASH', amount: toMoney(110000) }],
      expected: { rounding: -30, totalDue: 101300, changeTotal: 8700, applied: [101300] },
    },
  },
  {
    id: 'V-06',
    description: 'Contoh 3a: Bill discount 10%, SC 5% taxable, Exclusive PB1 10%',
    input: {
      lines: V06_LINES,
      billDiscount: { kind: 'PERCENT', percent: '10.0000' },
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PB1',
        taxRate: '10.0000',
        serviceChargeEnabled: true,
        serviceChargeRate: '5.0000',
        serviceChargeTaxable: true,
      },
    },
    expected: {
      grossTotal: toMoney(130500),
      billDiscountTotal: toMoney(13050),
      netSubtotal: toMoney(117450),
      serviceCharge: toMoney(5873),
      taxBase: toMoney(123323),
      taxAmount: toMoney(12332),
      dpp: toMoney(123323),
      grandTotal: toMoney(135655),
    },
    settlement: {
      cashRoundingUnit: 100,
      payments: [{ methodCode: 'CASH', kind: 'CASH', amount: toMoney(150000) }],
      expected: { rounding: 45, totalDue: 135700, changeTotal: 14300, applied: [135700] },
    },
  },
  {
    id: 'V-07',
    description: 'Contoh 3b: SC 5% NOT taxable, Exclusive PB1 10%',
    input: {
      lines: V06_LINES,
      billDiscount: { kind: 'PERCENT', percent: '10.0000' },
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PB1',
        taxRate: '10.0000',
        serviceChargeEnabled: true,
        serviceChargeRate: '5.0000',
        serviceChargeTaxable: false,
      },
    },
    expected: {
      billDiscountTotal: toMoney(13050),
      netSubtotal: toMoney(117450),
      serviceCharge: toMoney(5873),
      taxBase: toMoney(117450),
      taxAmount: toMoney(11745),
      dpp: toMoney(117450),
      grandTotal: toMoney(135068),
    },
    settlement: {
      cashRoundingUnit: 100,
      payments: [{ methodCode: 'CASH', kind: 'CASH', amount: toMoney(150000) }],
      expected: { rounding: 32, totalDue: 135100, changeTotal: 14900, applied: [135100] },
    },
  },
  {
    id: 'V-08',
    description: 'Contoh 4: Inclusive PB1 10% with taxable SC 5%',
    input: {
      lines: V06_LINES,
      billDiscount: { kind: 'PERCENT', percent: '10.0000' },
      config: {
        priceTaxMode: 'INCLUSIVE',
        taxProfile: 'PB1',
        taxRate: '10.0000',
        serviceChargeEnabled: true,
        serviceChargeRate: '5.0000',
        serviceChargeTaxable: true,
      },
    },
    expected: {
      netSubtotal: toMoney(117450),
      serviceCharge: toMoney(5873),
      taxBase: toMoney(123323),
      taxAmount: toMoney(11211),
      dpp: toMoney(112112),
      grandTotal: toMoney(123323),
    },
    settlement: {
      cashRoundingUnit: 100,
      payments: [{ methodCode: 'CASH', kind: 'CASH', amount: toMoney(130000) }],
      expected: { rounding: -23, totalDue: 123300, changeTotal: 6700, applied: [123300] },
    },
  },
  {
    id: 'V-09',
    description: 'Contoh 5: LR tax allocation on V-04',
    input: {
      lines: V04_LINES,
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PPN',
        taxRate: '11.0000',
        serviceChargeEnabled: false,
        serviceChargeRate: '0.0000',
        serviceChargeTaxable: true,
      },
    },
    expected: {
      taxAmount: toMoney(11146),
      taxAllocs: [4070, 1760, 5316],
    },
  },
  {
    id: 'V-30',
    description: 'Open price line alongside normal item, Exclusive PPN 11%',
    input: {
      lines: [
        {
          lineNo: 1,
          skuId: 'sku-kopi',
          uomId: 'uom-pcs',
          qty: parseQty('2'),
          unitPrice: toMoney(18500),
          taxable: true,
        },
        {
          lineNo: 2,
          skuId: 'sku-open',
          uomId: 'uom-pcs',
          qty: parseQty('1'),
          unitPrice: toMoney(12500),
          taxable: true,
          isOpenPrice: true,
        },
      ],
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PPN',
        taxRate: '11.0000',
        serviceChargeEnabled: false,
        serviceChargeRate: '0.0000',
        serviceChargeTaxable: true,
      },
    },
    expected: {
      grossTotal: toMoney(49500),
      netSubtotal: toMoney(49500),
      taxAmount: toMoney(5445),
      grandTotal: toMoney(54945),
    },
    settlement: {
      cashRoundingUnit: 100,
      payments: [{ methodCode: 'CASH', kind: 'CASH', amount: toMoney(60000) }],
      expected: { rounding: -45, totalDue: 54900, changeTotal: 5100, applied: [54900] },
    },
  },
  {
    id: 'V-79',
    description: 'PB1 + PPN exclusive, no service charge',
    input: {
      lines: [
        { lineNo: 1, skuId: 'sku-a', uomId: 'uom-pcs', qty: parseQty('1'), unitPrice: toMoney(20000), taxable: true, taxCode: 'PB1' },
        { lineNo: 2, skuId: 'sku-b', uomId: 'uom-pcs', qty: parseQty('1'), unitPrice: toMoney(10000), taxable: true, taxCode: 'PPN' },
      ],
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PPN_PB1',
        taxRate: '0',
        ppnRate: '11.0000',
        pb1Rate: '10.0000',
        serviceChargeEnabled: false,
        serviceChargeRate: '0.0000',
        serviceChargeTaxable: true,
      },
    },
    expected: {
      netSubtotal: toMoney(30000),
      serviceCharge: toMoney(0),
      taxBase: toMoney(30000),
      taxAmount: toMoney(3100),
      dpp: toMoney(30000),
      grandTotal: toMoney(33100),
      taxAllocs: [2000, 1100],
    },
  },
  {
    id: 'V-80',
    description: 'PB1 + PPN + exempt exclusive, taxable service charge 5%',
    input: {
      lines: V80_LINES,
      config: V80_CONFIG,
    },
    expected: {
      netSubtotal: toMoney(35000),
      serviceCharge: toMoney(1000),
      taxBase: toMoney(31000),
      taxAmount: toMoney(3200),
      dpp: toMoney(31000),
      grandTotal: toMoney(39200),
      taxAllocs: [2100, 1100, 0],
    },
  },
  {
    id: 'V-81',
    description: 'PB1 + PPN inclusive, no service charge',
    input: {
      lines: [
        { lineNo: 1, skuId: 'sku-a', uomId: 'uom-pcs', qty: parseQty('1'), unitPrice: toMoney(11000), taxable: true, taxCode: 'PB1' },
        { lineNo: 2, skuId: 'sku-b', uomId: 'uom-pcs', qty: parseQty('1'), unitPrice: toMoney(11100), taxable: true, taxCode: 'PPN' },
      ],
      config: {
        priceTaxMode: 'INCLUSIVE',
        taxProfile: 'PPN_PB1',
        taxRate: '0',
        ppnRate: '11.0000',
        pb1Rate: '10.0000',
        serviceChargeEnabled: false,
        serviceChargeRate: '0.0000',
        serviceChargeTaxable: true,
      },
    },
    expected: {
      netSubtotal: toMoney(22100),
      taxBase: toMoney(22100),
      taxAmount: toMoney(2100),
      dpp: toMoney(20000),
      grandTotal: toMoney(22100),
      taxAllocs: [1000, 1100],
    },
  },
  {
    id: 'V-82',
    description: 'PB1 + PPN + exempt exclusive, non-taxable SC 10%, 10% bill discount',
    input: {
      lines: [
        { lineNo: 1, skuId: 'sku-a', uomId: 'uom-pcs', qty: parseQty('1'), unitPrice: toMoney(30000), taxable: true, taxCode: 'PB1' },
        { lineNo: 2, skuId: 'sku-b', uomId: 'uom-pcs', qty: parseQty('1'), unitPrice: toMoney(20000), taxable: true, taxCode: 'PPN' },
        { lineNo: 3, skuId: 'sku-c', uomId: 'uom-pcs', qty: parseQty('1'), unitPrice: toMoney(10000), taxable: false },
      ],
      billDiscount: { kind: 'PERCENT', percent: '10.0000' },
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PPN_PB1',
        taxRate: '0',
        ppnRate: '11.0000',
        pb1Rate: '10.0000',
        serviceChargeEnabled: true,
        serviceChargeRate: '10.0000',
        serviceChargeTaxable: false,
      },
    },
    expected: {
      billDiscountTotal: toMoney(6000),
      netSubtotal: toMoney(54000),
      serviceCharge: toMoney(2700),
      taxBase: toMoney(45000),
      taxAmount: toMoney(4680),
      dpp: toMoney(45000),
      grandTotal: toMoney(61380),
      billDiscountAllocs: [3000, 2000, 1000],
      taxAllocs: [2700, 1980, 0],
    },
  },
  {
    id: 'V-86',
    description:
      'Line discount and PB1 over menu price plus modifier delta: unit price 35,000 + 5,000 = 40,000, qty 2, 10% line discount',
    input: {
      lines: [
        {
          lineNo: 1,
          skuId: 'sku-nasgor',
          uomId: 'uom-porsi',
          qty: parseQty('2'),
          unitPrice: toMoney(40000),
          taxable: true,
          discount: { kind: 'PERCENT', percent: '10.0000' },
        },
      ],
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PB1',
        taxRate: '10.0000',
        serviceChargeEnabled: false,
        serviceChargeRate: '0',
        serviceChargeTaxable: false,
      },
    },
    expected: {
      grossTotal: toMoney(80000),
      lineDiscountTotal: toMoney(8000),
      netSubtotal: toMoney(72000),
      taxAmount: toMoney(7200),
      grandTotal: toMoney(79200),
      lineGrosses: [80000],
      lineDiscounts: [8000],
      taxAllocs: [7200],
    },
  },
  {
    id: 'V-87',
    description:
      'Option quantity: unit price 30,000 + 3,000 x 2 = 36,000, qty 2, 10% line discount, PB1 10% exclusive',
    input: {
      lines: [
        {
          lineNo: 1,
          skuId: 'sku-nasgor',
          uomId: 'uom-porsi',
          qty: parseQty('2'),
          unitPrice: toMoney(36000),
          taxable: true,
          discount: { kind: 'PERCENT', percent: '10.0000' },
        },
      ],
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PB1',
        taxRate: '10.0000',
        serviceChargeEnabled: false,
        serviceChargeRate: '0',
        serviceChargeTaxable: false,
      },
    },
    expected: {
      grossTotal: toMoney(72000),
      lineDiscountTotal: toMoney(7200),
      netSubtotal: toMoney(64800),
      taxAmount: toMoney(6480),
      grandTotal: toMoney(71280),
      lineGrosses: [72000],
      lineDiscounts: [7200],
      taxAllocs: [6480],
    },
  },
]

export const SPLIT_CALC_VECTORS: readonly SplitCalcVector[] = [
  {
    id: 'V-19',
    description: 'Split by item into 2 bills with Exclusive PB1 10% and taxable SC 5%',
    mode: 'ITEM',
    input: {
      lines: V06_LINES,
      config: {
        priceTaxMode: 'EXCLUSIVE',
        taxProfile: 'PB1',
        taxRate: '10.0000',
        serviceChargeEnabled: true,
        serviceChargeRate: '5.0000',
        serviceChargeTaxable: true,
      },
    },
    itemGroups: [
      [
        {
          lineNo: 1,
          skuId: 'sku-nasgor',
          uomId: 'uom-porsi',
          qty: parseQty('2'),
          unitPrice: toMoney(35000),
          taxable: true,
        },
      ],
      [
        {
          lineNo: 1,
          skuId: 'sku-esteh',
          uomId: 'uom-gelas',
          qty: parseQty('2'),
          unitPrice: toMoney(8000),
          taxable: true,
        },
        {
          lineNo: 2,
          skuId: 'sku-ayam',
          uomId: 'uom-porsi',
          qty: parseQty('1'),
          unitPrice: toMoney(44500),
          taxable: true,
        },
      ],
    ],
    expectedChildren: [
      {
        netSubtotal: toMoney(70000),
        serviceCharge: toMoney(3500),
        taxBase: toMoney(73500),
        taxAmount: toMoney(7350),
        dpp: toMoney(73500),
        grandTotal: toMoney(80850),
      },
      {
        netSubtotal: toMoney(60500),
        serviceCharge: toMoney(3025),
        taxBase: toMoney(63525),
        taxAmount: toMoney(6353),
        dpp: toMoney(63525),
        grandTotal: toMoney(69878),
      },
    ],
  },
  {
    id: 'V-20',
    description: 'Split equal 3 ways on V-08 Contoh 4 (Inclusive PB1 10%, taxable SC 5%, grandTotal 123323)',
    mode: 'EQUAL',
    input: {
      lines: V06_LINES,
      billDiscount: { kind: 'PERCENT', percent: '10.0000' },
      config: {
        priceTaxMode: 'INCLUSIVE',
        taxProfile: 'PB1',
        taxRate: '10.0000',
        serviceChargeEnabled: true,
        serviceChargeRate: '5.0000',
        serviceChargeTaxable: true,
      },
    },
    shareCount: 3,
    expectedChildren: [
      {
        netSubtotal: toMoney(39150),
        serviceCharge: toMoney(1958),
        taxBase: toMoney(41108),
        taxAmount: toMoney(3737),
        dpp: toMoney(37371),
        grandTotal: toMoney(41108),
      },
      {
        netSubtotal: toMoney(39150),
        serviceCharge: toMoney(1958),
        taxBase: toMoney(41108),
        taxAmount: toMoney(3737),
        dpp: toMoney(37371),
        grandTotal: toMoney(41108),
      },
      {
        netSubtotal: toMoney(39150),
        serviceCharge: toMoney(1957),
        taxBase: toMoney(41107),
        taxAmount: toMoney(3737),
        dpp: toMoney(37370),
        grandTotal: toMoney(41107),
      },
    ],
  },
  {
    id: 'V-83',
    description: 'Equal split 3-way of V-80 (PB1 + PPN + exempt, exclusive, taxable SC 5%)',
    mode: 'EQUAL',
    shareCount: 3,
    input: {
      lines: V80_LINES,
      config: V80_CONFIG,
    },
    expectedChildren: [
      {
        netSubtotal: toMoney(11668),
        serviceCharge: toMoney(333),
        taxBase: toMoney(10334),
        taxAmount: toMoney(1066),
        dpp: toMoney(10334),
        grandTotal: toMoney(13067),
      },
      {
        netSubtotal: toMoney(11667),
        serviceCharge: toMoney(333),
        taxBase: toMoney(10333),
        taxAmount: toMoney(1067),
        dpp: toMoney(10333),
        grandTotal: toMoney(13067),
      },
      {
        netSubtotal: toMoney(11665),
        serviceCharge: toMoney(334),
        taxBase: toMoney(10333),
        taxAmount: toMoney(1067),
        dpp: toMoney(10333),
        grandTotal: toMoney(13066),
      },
    ],
  },
]
