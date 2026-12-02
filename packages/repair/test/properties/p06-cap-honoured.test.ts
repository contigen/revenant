// Feature: repair-loop, Property 6: Cap honoured.
// For all Raw_Lines and Search_Budgets, the recorded Evaluations never exceed
// the Search_Budget, and when a line is Capped its Complete_Level is below
// the level at which an uncapped search would have stopped (best level plus
// one).
//
// **Validates: Requirements 6.5, 6.6, 14.6**
// - 6.5: when the Evaluations reach the Search_Budget before the search
//   stops, the search stops, marks the line Capped and keeps only Survivors
//   at or below the Complete_Level.
// - 6.6: the Evaluations, Complete_Level, Best_Level and Capped flag are
//   recorded.
// - 14.6: the property itself.
//
// Each run searches a confused truthful line twice: once with an unlimited
// budget (the reference, needing `natural` Evaluations) and once with a small
// budget. The budget is either drawn from 1-500, so capping happens often, or
// placed at `natural - 1`, `natural` or `natural + 1`, so the boundary is hit
// (a budget equal to `natural` runs out exactly at the natural stop and must
// not cap). The capped search must agree with the reference on every level
// it completed. All text is generated; none is a magazine listing.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { computeC64Proofreader2 as dialect } from '@revenant/dialects'
import { searchLine } from '../../src/search.ts'
import {
  splitRawLine,
  type Reading,
  type SplitResult,
} from '../../src/split.ts'
import { confusedLine } from '../arbitraries.ts'

const NUM_RUNS = 300

/** Budget large enough that the reference search never caps. */
const UNLIMITED = Number.MAX_SAFE_INTEGER

/** A Reading of a line misread at 0-3 positions. */
const reading: fc.Arbitrary<Reading> = fc
  .integer({ min: 0, max: 3 })
  .chain(e => confusedLine(e, dialect))
  .map(line => splitRawLine(line.raw, dialect))
  .filter((result): result is Extract<SplitResult, { ok: true }> => result.ok)
  .map(result => result.reading)

/** A budget: absolute (1-500) or an offset from the natural Evaluations. */
type BudgetPick =
  | { readonly kind: 'absolute'; readonly value: number }
  | { readonly kind: 'near'; readonly offset: number }

const budgetPick: fc.Arbitrary<BudgetPick> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc
      .integer({ min: 1, max: 500 })
      .map(value => ({ kind: 'absolute', value }) as const),
  },
  {
    weight: 1,
    arbitrary: fc
      .integer({ min: -1, max: 1 })
      .map(offset => ({ kind: 'near', offset }) as const),
  },
)

describe('Property 6: Cap honoured', () => {
  it('Evaluations stay within the budget and a capped search keeps only complete levels', () => {
    let cappedRuns = 0
    let uncappedRuns = 0

    fc.assert(
      fc.property(
        reading,
        fc.integer({ min: 0, max: 3 }),
        budgetPick,
        (read, maxEdits, pick) => {
          const reference = searchLine(read, dialect, maxEdits, UNLIMITED)
          expect(reference.stats.capped).toBe(false)
          const natural = reference.stats.evaluations
          const budget =
            pick.kind === 'absolute'
              ? pick.value
              : Math.max(1, natural + pick.offset)

          const result = searchLine(read, dialect, maxEdits, budget)
          const { stats } = result

          // Req 6.5, 6.6: never more Evaluations than the budget.
          expect(stats.evaluations).toBeLessThanOrEqual(budget)

          // Capped exactly when the uncapped search needs more than the
          // budget; a budget equal to `natural` does not cap.
          expect(stats.capped).toBe(natural > budget)

          if (!stats.capped) {
            uncappedRuns++
            expect(result).toEqual(reference)
            return
          }
          cappedRuns++

          // Capped: the whole budget was used.
          expect(stats.evaluations).toBe(budget)

          // Complete_Level is below the level the uncapped search stopped at
          // (best level plus one, or maxEdits, whichever is lower).
          const best = reference.stats.bestLevel
          const stopLevel =
            best === null ? maxEdits : Math.min(best + 1, maxEdits)
          expect(reference.stats.completeLevel).toBe(stopLevel)
          expect(stats.completeLevel).toBeLessThan(stopLevel)
          expect(stats.completeLevel).toBeGreaterThanOrEqual(-1)

          // Only Survivors at or below the Complete_Level, and exactly the
          // reference's Survivors at those levels, in the same order.
          for (const candidate of result.candidates) {
            expect(candidate.edits).toBeLessThanOrEqual(stats.completeLevel)
          }
          expect(result.candidates).toEqual(
            reference.candidates.filter(c => c.edits <= stats.completeLevel),
          )

          // Best_Level is the reference's when that level was completed.
          expect(stats.bestLevel).toBe(
            best !== null && best <= stats.completeLevel ? best : null,
          )
        },
      ),
      { numRuns: NUM_RUNS },
    )

    // Both outcomes occur, so the property exercises capping.
    expect(cappedRuns).toBeGreaterThan(0)
    expect(uncappedRuns).toBeGreaterThan(0)
  })
})
