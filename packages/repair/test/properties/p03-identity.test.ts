// Feature: repair-loop, Property 3: Identity.
// For all lines formatted with `formatRawLine` whose code equals
// `dialect.checksum(lineNo, text)`, whose text passes `lintOk` and does not
// start with a digit, `repairLine` returns status `VERIFIED` with a chosen
// candidate of 0 edits whose line number, text and code equal the line.
//
// **Validates: Requirements 4.8, 6.1, 9.6, 14.3**
// - 4.8: the clean line splits back to a Reading equal to the line.
// - 6.1: level 0 is searched first, so the Best_Level is 0 and the search
//   stops after level 1 (or at level 0 when `maxEdits` is 0).
// - 9.6: exactly one Live_Candidate has the lowest Edit_Count, so the line is
//   `VERIFIED` with Resolution `auto` and that candidate as `chosen`.
// - 14.3: the identity itself.
//
// Why the line is always `VERIFIED`: a 0-edit Assignment keeps every
// character as read, so the only 0-edit candidate is the reading itself, and
// it survives because its code is its checksum and its text passes `lintOk`.
// A 1-edit checksum collision may also survive (about 1 in 256 per
// alternative), but the status uses only the lowest live Edit_Count, so a
// collision adds a candidate without changing the status or the choice. On a
// page whose truthful line numbers strictly increase, every truth candidate
// fits the Page_Pass (the truths themselves are an increasing choice), so the
// same holds line by line.
//
// All text is generated from statement templates; none is a magazine listing.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { computeC64Proofreader2 as dialect } from '@revenant/dialects'
import {
  MAX_EDITS_LIMIT,
  repairLine,
  repairPage,
  type LineRepair,
  type RepairOptions,
} from '../../src/repair.ts'
import { formatRawLine, splitRawLine } from '../../src/split.ts'
import { programText, truthfulLine, type TruthLine } from '../arbitraries.ts'

const NUM_RUNS = 200
const PAGE_RUNS = 100
const MAX_PAGE_LINES = 8

/** Default options, or an explicit `maxEdits` from 0 to the limit. */
const options: fc.Arbitrary<RepairOptions> = fc.oneof(
  fc.constant({}),
  fc.integer({ min: 0, max: MAX_EDITS_LIMIT }).map(maxEdits => ({ maxEdits })),
)

/** A page of truthful lines whose line numbers strictly increase. */
const increasingPage: fc.Arbitrary<TruthLine[]> = fc
  .uniqueArray(fc.integer({ min: 0, max: 63999 }), {
    minLength: 1,
    maxLength: MAX_PAGE_LINES,
  })
  .map(lineNos => [...lineNos].sort((a, b) => a - b))
  .chain(lineNos =>
    fc
      .array(programText, {
        minLength: lineNos.length,
        maxLength: lineNos.length,
      })
      .map(texts =>
        lineNos.map((lineNo, i) => {
          const text = texts[i] ?? ''
          return { lineNo, text, code: dialect.checksum(lineNo, text) }
        }),
      ),
  )

/** Asserts the identity outcome for one repaired clean line. */
function expectIdentity(line: LineRepair, truth: TruthLine): void {
  expect(line.status).toBe('VERIFIED')
  expect(line.resolution).toBe('auto')
  expect(line.unresolvedReason).toBeUndefined()
  const chosen = line.chosen
  expect(chosen).toBeDefined()
  if (chosen === undefined) return
  expect(chosen.origin).toBe('search')
  expect(chosen.edits).toBe(0)
  expect(chosen.changes).toEqual([])
  expect(chosen.orderOk).toBe(true)
  expect({
    lineNo: chosen.lineNo,
    text: chosen.text,
    code: chosen.code,
  }).toEqual(truth)
  // The top-ranked candidate, and the only one with 0 edits.
  expect(line.candidates[0]).toBe(chosen)
  expect(line.candidates.filter(c => c.edits === 0)).toHaveLength(1)
  expect(line.note.bestLiveEdits).toBe(0)
  expect(line.note.bestLiveCount).toBe(1)
}

describe('Property 3: Identity', () => {
  it('a clean truthful line repairs to itself with 0 edits and VERIFIED', () => {
    fc.assert(
      fc.property(truthfulLine(dialect), options, (truth, opts) => {
        const raw = { text: formatRawLine(truth) }

        // Req 4.8: the clean line splits back to itself.
        const split = splitRawLine(raw, dialect)
        expect(split.ok).toBe(true)
        if (!split.ok) return

        const line = repairLine(raw, dialect, opts)
        expect(line.failure).toBeUndefined()
        expectIdentity(line, truth)

        // Req 6.1: level 0 holds the reading, so the search stops after the
        // level that follows it.
        const maxEdits = opts.maxEdits ?? 4
        expect(line.stats.bestLevel).toBe(0)
        expect(line.stats.completeLevel).toBe(Math.min(1, maxEdits))
        expect(line.stats.capped).toBe(false)
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('a page of clean truthful lines with increasing numbers is all VERIFIED', () => {
    fc.assert(
      fc.property(increasingPage, options, (truths, opts) => {
        const page = repairPage(
          truths.map(truth => ({ text: formatRawLine(truth) })),
          dialect,
          opts,
        )
        expect(page.ordering).toEqual({ kind: 'ok' })
        expect(page.lines).toHaveLength(truths.length)
        page.lines.forEach((line, i) => {
          const truth = truths[i]
          expect(truth).toBeDefined()
          if (truth !== undefined) expectIdentity(line, truth)
        })
      }),
      { numRuns: PAGE_RUNS },
    )
  })
})
