// Feature: repair-loop, Property 4: Recovery under confusion noise.
// For all truthful lines with `e` confusion-map substitutions at distinct
// positions, `e` at most `maxEdits`, and an uncapped search, either the truth
// line is among the Repair_Candidates, or some Repair_Candidate has at most
// `e − 2` edits (a strictly cheaper collision).
//
// **Validates: Requirements 6.1, 6.3, 14.4**
// - 6.1: levels are searched in Edit_Count order, so the truth (a Survivor
//   at Edit_Count `e`) is reached unless the search stops earlier.
// - 6.3: the candidates are exactly the Survivors at or below the
//   Complete_Level, so the truth is kept whenever `e` is at most the
//   Complete_Level.
// - 14.4: the recovery property itself.
//
// Why the disjunction: the search stops after the Best_Level plus one
// (Req 6.2). A chance checksum collision at Edit_Count `e − 2` or less sets
// the Complete_Level below `e`, and the truth is then never evaluated. The
// test checks the design's conditions directly: whenever `e` is at most the
// Complete_Level the truth must be a candidate, and otherwise the Best_Level
// must be at most `e − 2`. How often the truth is ranked first is counted and
// logged for information only; no rate is asserted. All text is generated;
// none is a magazine listing.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { computeC64Proofreader2 as dialect } from '@revenant/dialects'
import { repairLine, type RepairCandidate } from '../../src/repair.ts'
import { confusedLine, type TruthLine } from '../arbitraries.ts'

const NUM_RUNS = 150

/** Uncapped: the largest accepted Search_Budget (Req 3.4). */
const UNCAPPED = 10_000_000

const isTruth = (c: RepairCandidate, truth: TruthLine): boolean =>
  c.lineNo === truth.lineNo && c.text === truth.text && c.code === truth.code

/** `e` from 1 to 3 and a `maxEdits` of `e` or `e + 1`. */
const recoveryCase = fc
  .integer({ min: 1, max: 3 })
  .chain(e =>
    fc.record({
      e: fc.constant(e),
      maxEdits: fc.integer({ min: e, max: e + 1 }),
      line: confusedLine(e),
    }),
  )

describe('Property 4: Recovery under confusion noise', () => {
  it('finds the truth unless a candidate with at most e − 2 edits exists', () => {
    const tally = { runs: 0, recovered: 0, topRanked: 0, cheaperCollision: 0 }
    fc.assert(
      fc.property(recoveryCase, ({ e, maxEdits, line }) => {
        const repair = repairLine(line.raw, dialect, {
          maxEdits,
          maxCandidates: UNCAPPED,
        })
        const { stats, candidates } = repair
        tally.runs++

        // Preconditions of the design statement: the line splits and the
        // search is not capped.
        expect(repair.reading).not.toBeNull()
        expect(stats.capped).toBe(false)

        // The truth is a Survivor at level e ≤ maxEdits, so some Survivor
        // exists at e or below and the search completes its Best_Level.
        expect(stats.bestLevel).not.toBeNull()
        const bestLevel = stats.bestLevel ?? Infinity
        expect(bestLevel).toBeLessThanOrEqual(e)
        expect(stats.completeLevel).toBe(Math.min(bestLevel + 1, maxEdits))

        const truth = candidates.find(c => isTruth(c, line.truth))
        const cheaper = candidates.some(c => c.edits <= e - 2)

        // Property 4 as stated in the design.
        expect(truth !== undefined || cheaper).toBe(true)

        if (e <= stats.completeLevel) {
          // Req 6.1, 6.3: the truth's level was completed, so it is kept,
          // with exactly the substituted positions as its changes.
          expect(truth).toBeDefined()
          expect(truth?.edits).toBe(e)
          expect(truth?.changes.map(ch => ch.rawIndex)).toEqual(
            line.changedIndices,
          )
        } else {
          // The search stopped below e: only a Best_Level of e − 2 or less
          // does that.
          expect(bestLevel).toBeLessThanOrEqual(e - 2)
          expect(cheaper).toBe(true)
        }

        if (truth !== undefined) tally.recovered++
        else tally.cheaperCollision++
        if (candidates[0] !== undefined && isTruth(candidates[0], line.truth))
          tally.topRanked++
      }),
      { numRuns: NUM_RUNS },
    )
    // Informational only: how often the truth was recovered and ranked first.
    console.info(
      `Property 4: ${tally.recovered}/${tally.runs} recovered, ` +
        `${tally.topRanked}/${tally.runs} truth ranked first, ` +
        `${tally.cheaperCollision}/${tally.runs} stopped by a cheaper collision`,
    )
  })
})
