// Feature: project-foundation, Property 4: Exempt paths are never flagged
//
// For any exemptPath (under `corpus/` or `local/`, sometimes with a leading
// `./` or `\` separators) and any text, including text with more than
// LISTING_THRESHOLD listingLine lines and more than DUMP_THRESHOLD
// byteDumpLine lines, scanText(path, text) returns an empty list.
//
// The same text under a nonExemptPath is flagged with both kinds, so the
// property is not vacuous: the text really is above both thresholds.
//
// **Validates: Requirements 10.4**
// - 10.4: WHEN the Guard_Scanner receives an Exempt_Path, THE Guard_Scanner
//         SHALL return no finding for any text.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { DUMP_THRESHOLD, LISTING_THRESHOLD, scanText } from '../../src/scan.ts'
import {
  byteDumpLine,
  exemptPath,
  listingLine,
  nonExemptPath,
  ordinaryLine,
} from '../arbitraries.ts'

const RUNS = { numRuns: 200 }

/**
 * A file's text with more than LISTING_THRESHOLD listing lines and more than
 * DUMP_THRESHOLD byte-dump lines, shuffled among 0–20 ordinary lines and
 * joined with `\n` or `\r\n`.
 */
const textAboveBothThresholds: fc.Arbitrary<string> = fc
  .tuple(
    fc.array(listingLine, {
      minLength: LISTING_THRESHOLD + 1,
      maxLength: LISTING_THRESHOLD + 20,
    }),
    fc.array(byteDumpLine, {
      minLength: DUMP_THRESHOLD + 1,
      maxLength: DUMP_THRESHOLD + 20,
    }),
    fc.array(ordinaryLine, { maxLength: 20 }),
    fc.constantFrom('\n', '\r\n'),
  )
  .chain(([listing, dump, ordinary, eol]) => {
    const all = [...listing, ...dump, ...ordinary]
    return fc
      .shuffledSubarray(all, { minLength: all.length, maxLength: all.length })
      .map((lines) => lines.join(eol))
  })

describe('Property 4: Exempt paths are never flagged', () => {
  it('returns [] for an exempt path, while the same text under a non-exempt path is flagged', () => {
    fc.assert(
      fc.property(
        exemptPath,
        nonExemptPath,
        textAboveBothThresholds,
        (exempt, nonExempt, text) => {
          expect(scanText(exempt, text)).toEqual([])
          const kinds = scanText(nonExempt, text).map((f) => f.kind)
          expect(kinds).toEqual(['listing', 'byte-dump'])
        },
      ),
      RUNS,
    )
  })
})
