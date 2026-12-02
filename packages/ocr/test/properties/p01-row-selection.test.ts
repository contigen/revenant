// Feature: ocr-adapters, Property 1: Row selection keeps exactly the listing rows.
// For any page made of generated listing rows (a line number of 1 to 5
// characters, each a digit or a Digit_Like character of the Dialect,
// followed by at least one more token) interleaved in any order with
// generated non-listing lines (blank, a single token, or a first token that
// is longer than 5 characters or holds a character that is neither a digit
// nor Digit_Like), `selectRows(page, computeC64Proofreader2)` returns the
// listing rows as the same objects in their page order, and returns every
// other line's index with the reason matching its class.
//
// **Validates: Requirements 3.1, 3.2, 15.1**
// - 3.1: exactly the listing rows are kept.
// - 3.2: kept lines are the page's own objects, unchanged and in page order;
//   each dropped line is reported by index with `blank`, `one-token` or
//   `no-line-number`.
// - 15.1: the property itself.
//
// The generators take Digit_Like from `digitLikeChars`, an independent
// reading of the Glossary, so the property also checks that `digitLikeSet`
// agrees with it. All text is generated; none is a magazine listing.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { computeC64Proofreader2 as dialect } from '@revenant/dialects'
import { digitLikeSet, selectRows } from '../../src/rows.ts'
import { digitLikeChars, rowSelectionPage } from '../arbitraries.ts'

const NUM_RUNS = 300

describe('Property 1: row selection keeps exactly the listing rows', () => {
  it('digitLikeSet equals the independent Digit_Like reference', () => {
    const expected = [...digitLikeChars(dialect)].sort()
    expect([...digitLikeSet(dialect)].sort()).toEqual(expected)
    // The generators rely on misread line numbers such as `l0`, `IO`, `S0`.
    expect(expected.length).toBeGreaterThan(0)
  })

  it('keeps the listing rows as the same objects, in order, and drops the rest with their reason', () => {
    fc.assert(
      fc.property(rowSelectionPage(dialect), c => {
        const before = structuredClone(c.page)
        const result = selectRows(c.page, dialect)

        // Req 3.1, 3.2: exactly the expected rows, the same objects, in order.
        expect(result.rows).toHaveLength(c.rows.length)
        result.rows.forEach((row, i) => expect(row).toBe(c.rows[i]))

        // Req 3.2: every other line's index, with the reason of its class.
        expect(result.dropped).toEqual(c.dropped)

        // Every line is either kept or dropped, never both.
        expect(result.rows.length + result.dropped.length).toBe(
          c.page.lines.length,
        )

        // Req 3.2: kept lines are unchanged; the page is not mutated.
        expect(c.page).toEqual(before)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})
