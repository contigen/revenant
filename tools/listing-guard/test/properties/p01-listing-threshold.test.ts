// Feature: project-foundation, Property 1: Listing finding appears exactly at the threshold, with exact lines
//
// For any non-exempt path, any n from 0 to 30, and any interleaving of n
// `listingLine` lines with 0–200 `ordinaryLine` lines, `scanText(path, text)`
// contains a `listing` finding if and only if n ≥ LISTING_THRESHOLD; when
// present, its `count` is n, its `threshold` is LISTING_THRESHOLD and its
// `lines` are the 1-based positions of the listing lines in ascending order;
// and a second call with the same arguments returns a deeply equal result.
//
// **Validates: Requirements 10.1, 10.3, 10.6**
// - 10.1: at least LISTING_THRESHOLD Listing_Line lines give a `listing`
//   finding with the count, the threshold and the 1-based line numbers.
// - 10.3: fewer than LISTING_THRESHOLD Listing_Line lines give no `listing`
//   finding (the ordinary lines are never Byte_Dump_Lines either).
// - 10.6: equal arguments give deeply equal results.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { LISTING_THRESHOLD, scanText } from '../../src/scan.ts'
import { listingLine, nonExemptPath, ordinaryLine } from '../arbitraries.ts'

/** One line of the generated file, tagged with whether it is a listing line. */
interface TaggedLine {
  readonly listing: boolean
  readonly text: string
}

/**
 * 0–30 listing lines and 0–200 ordinary lines in a random interleaving,
 * built by shuffling all of them together.
 */
const interleavedLines: fc.Arbitrary<TaggedLine[]> = fc
  .tuple(
    fc.array(listingLine, { minLength: 0, maxLength: 30 }),
    fc.array(ordinaryLine, { minLength: 0, maxLength: 200 }),
  )
  .chain(([listings, ordinaries]) => {
    const tagged: TaggedLine[] = [
      ...listings.map((text) => ({ listing: true, text })),
      ...ordinaries.map((text) => ({ listing: false, text })),
    ]
    return fc.shuffledSubarray(tagged, {
      minLength: tagged.length,
      maxLength: tagged.length,
    })
  })

describe('Property 1: listing finding appears exactly at the threshold', () => {
  it('reports n listing lines with exact count, threshold and lines iff n ≥ LISTING_THRESHOLD', () => {
    fc.assert(
      fc.property(nonExemptPath, interleavedLines, (path, tagged) => {
        const text = tagged.map((line) => line.text).join('\n')
        const expectedLines = tagged.flatMap((line, i) =>
          line.listing ? [i + 1] : [],
        )
        const n = expectedLines.length

        const result = scanText(path, text)
        const listingFindings = result.filter((f) => f.kind === 'listing')

        if (n >= LISTING_THRESHOLD) {
          expect(listingFindings).toEqual([
            {
              kind: 'listing',
              count: n,
              threshold: LISTING_THRESHOLD,
              lines: expectedLines,
            },
          ])
        } else {
          expect(listingFindings).toEqual([])
        }

        expect(scanText(path, text)).toEqual(result)
      }),
      { numRuns: 200 },
    )
  })
})
