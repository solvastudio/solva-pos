import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { barcodeKey, isGtinCandidate } from '~/modules/catalog/shared'
import { ownerClient, withClient } from '../integration/helpers/db'

const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const LOWER = 'abcdefghijklmnopqrstuvwxyz'

// Letters (ASCII and non-ASCII), digits, and punctuation; no whitespace so trim() cannot differ.
const keyArb = fc
  .stringMatching(/^[A-Za-zÀ-ÿİıßŞş0-9_.\-/]{1,30}$/)
  .filter((s) => !isGtinCandidate(s))

describe('barcodeKey vs the migration fold (translate A-Z to a-z)', () => {
  it('gives the same result as PostgreSQL translate() for non-GTIN codes', async () => {
    await withClient(ownerClient, async (client) => {
      await fc.assert(
        fc.asyncProperty(fc.array(keyArb, { minLength: 1, maxLength: 40 }), async (samples) => {
          const res = await client.query<{ key: string }>(
            `SELECT translate(v, $2, $3) AS key FROM unnest($1::text[]) WITH ORDINALITY AS t(v, n) ORDER BY n`,
            [samples, UPPER, LOWER],
          )
          expect(res.rows.map((r) => r.key)).toEqual(samples.map((s) => barcodeKey(s)))
        }),
        { numRuns: 100 },
      )
    })
  })
})
