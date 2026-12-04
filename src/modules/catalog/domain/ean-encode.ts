import { hasValidGtinCheckDigit } from './barcode'

const L_CODES = [
  '0001101',
  '0011001',
  '0010011',
  '0111101',
  '0100011',
  '0110001',
  '0101111',
  '0111011',
  '0110111',
  '0001011',
] as const
const R_CODES = L_CODES.map((p) => [...p].map((b) => (b === '1' ? '0' : '1')).join(''))
const G_CODES = R_CODES.map((p) => [...p].reverse().join(''))
const EAN13_PARITY = [
  'LLLLLL',
  'LLGLGG',
  'LLGGLG',
  'LLGGGL',
  'LGLLGG',
  'LGGLLG',
  'LGGGLL',
  'LGLGLG',
  'LGLGGL',
  'LGGLGL',
] as const

export type EanSymbology = 'EAN13' | 'UPCA' | 'EAN8'

export interface EanPattern {
  symbology: EanSymbology
  /** One character per module: '1' = bar, '0' = space. EAN-13/UPC-A: 95, EAN-8: 67. */
  modules: string
}

function encodeEan13Digits(code: string): string {
  const d = [...code].map(Number)
  const parity = EAN13_PARITY[d[0]!]!
  let m = '101'
  for (let i = 1; i <= 6; i += 1) {
    m += (parity[i - 1] === 'L' ? L_CODES : G_CODES)[d[i]!]
  }
  m += '01010'
  for (let i = 7; i <= 12; i += 1) m += R_CODES[d[i]!]
  return `${m}101`
}

function encodeEan8Digits(code: string): string {
  const d = [...code].map(Number)
  let m = '101'
  for (let i = 0; i < 4; i += 1) m += L_CODES[d[i]!]
  m += '01010'
  for (let i = 4; i < 8; i += 1) m += R_CODES[d[i]!]
  return `${m}101`
}

/**
 * Bar pattern for a printable label (BR-CAT-033). Only EAN-13, UPC-A (12 digits, printed as
 * EAN-13 with a leading 0) and EAN-8 with a correct check digit get bars; anything else
 * returns null and is printed as text only.
 */
export function encodeEanPattern(raw: string): EanPattern | null {
  const code = raw.trim()
  if (!/^\d+$/.test(code)) return null
  if (hasValidGtinCheckDigit(code) !== true) return null
  if (code.length === 13) return { symbology: 'EAN13', modules: encodeEan13Digits(code) }
  if (code.length === 12) return { symbology: 'UPCA', modules: encodeEan13Digits(`0${code}`) }
  if (code.length === 8) return { symbology: 'EAN8', modules: encodeEan8Digits(code) }
  return null
}
