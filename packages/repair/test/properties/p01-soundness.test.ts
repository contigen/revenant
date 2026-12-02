// Feature: repair-loop, Property 1: Search soundness.
// For all Raw_Lines, dialects and option values, every `search`-origin
// Repair_Candidate satisfies the Survivor conditions (its line number has no
// leading zero and is at most 63999, its text does not start with a digit,
// `dialect.checksum(lineNo, text)` equals its code, and `lintOk(text)` is
// true) and its `edits` equals the length of its `changes`; and every
// `VERIFIED` line with resolution `auto` has exactly one Live_Candidate at
// its lowest live Edit_Count.
//
// **Validates: Requirements 6.3, 6.4, 7.1, 9.6, 14.1**
// - 6.3: every candidate is a Survivor at or below the Complete_Level.
// - 6.4: `edits` is the Edit_Count, `lintOk` is true, and each change records
//   the raw index, the character read and the character chosen. Checked
//   against the Reading: a candidate differs from the normalised reading only
//   at positions where it holds one of that position's alternatives, every
//   forced position changes, and `changes` lists exactly those positions.
// - 7.1: candidates are ranked by `edits` ascending, likelihood descending,
//   then line number, text and code ascending.
// - 9.6: an `auto` line's chosen candidate is a live element of `candidates`
//   and the only Live_Candidate at the lowest live Edit_Count.
// - 14.1: the property itself.
//
// Pages of one to four lines run through `repairPage`, so the Page_Pass can
// mark candidates not `orderOk`. Lines are truthful lines misread at 0-3
// confusion-map positions, or short character soup rich in confusable and
// forced characters; some carry a confidence array, and the options vary
// `maxEdits`, `maxCandidates` and `confidenceThreshold`. All text is
// generated; none is a magazine listing.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { lintOk } from '@revenant/core'
import { computeC64Proofreader2 as dialect } from '@revenant/dialects'
import {
  repairPage,
  type LineRepair,
  type RepairCandidate,
  type RepairOptions,
} from '../../src/repair.ts'
import type { Position, RawLine } from '../../src/split.ts'
import { confusedLine } from '../arbitraries.ts'

const NUM_RUNS = 150

const MAX_LINE_NO = 63999

/** Characters for hand-rolled short lines: confusable, structural, forced. */
const LINE_NO_CHARS = '0123456789OoIlSBZ'
const TEXT_CHARS = 'A0O1I5S8B2Z6G7DQ,.;:"\' =|lo+'
const CODE_CHARS = `${dialect.codeAlphabet}0852I6`

/** A short Raw_Line built character by character; most have no Survivor. */
const shortText: fc.Arbitrary<string> = fc
  .tuple(
    fc.string({
      unit: fc.constantFrom(...LINE_NO_CHARS),
      minLength: 1,
      maxLength: 5,
    }),
    fc.string({ unit: fc.constantFrom(...TEXT_CHARS), maxLength: 8 }),
    fc.string({
      unit: fc.constantFrom(...CODE_CHARS),
      minLength: 2,
      maxLength: 2,
    }),
  )
  .map(([n, t, c]) => (t.trim() === '' ? `${n} ${c}` : `${n} ${t.trim()} ${c}`))

/** Truthful lines misread at 0-3 confusion-map positions. */
const confusedText: fc.Arbitrary<string> = fc
  .integer({ min: 0, max: 3 })
  .chain(e => confusedLine(e))
  .map(line => line.raw.text)

/** A Raw_Line, with a confidence array about a third of the time. */
const rawLine: fc.Arbitrary<RawLine> = fc
  .oneof(
    { weight: 3, arbitrary: confusedText },
    { weight: 1, arbitrary: shortText },
  )
  .chain(text =>
    fc.oneof(
      { weight: 2, arbitrary: fc.constant<RawLine>({ text }) },
      {
        weight: 1,
        arbitrary: fc
          .array(fc.double({ min: 0, max: 1, noNaN: true }), {
            minLength: text.length,
            maxLength: text.length,
          })
          .map((confidence): RawLine => ({ text, confidence })),
      },
    ),
  )

const options: fc.Arbitrary<RepairOptions> = fc.record(
  {
    maxEdits: fc.integer({ min: 0, max: 3 }),
    maxCandidates: fc.oneof(
      fc.integer({ min: 1, max: 200 }),
      fc.integer({ min: 201, max: 20_000 }),
    ),
    confidenceThreshold: fc.double({ min: 0, max: 1, noNaN: true }),
  },
  { requiredKeys: ['maxEdits', 'maxCandidates'] },
)

const compareUnits = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0

/** Req 7.1 ranking, written out independently of `repair.ts`. */
function rankOrder(a: RepairCandidate, b: RepairCandidate): number {
  if (a.edits !== b.edits) return a.edits - b.edits
  if (a.likelihood !== b.likelihood) return b.likelihood - a.likelihood
  if (a.lineNo !== b.lineNo) return a.lineNo - b.lineNo
  return compareUnits(a.text, b.text) || compareUnits(a.code, b.code)
}

/** The candidate's character at each position of one field. */
function checkField(
  positions: readonly Position[],
  value: string,
  changed: Map<number, string>,
): void {
  expect(value.length).toBe(positions.length)
  positions.forEach((p, i) => {
    const ch = value.charAt(i)
    if (ch === p.read) {
      expect(p.forced).toBe(false)
    } else {
      expect(p.alternatives).toContain(ch)
      changed.set(p.rawIndex, ch)
    }
  })
}

function checkCandidate(
  line: LineRepair,
  c: RepairCandidate,
  maxEdits: number,
): void {
  const { reading } = line
  expect(reading).not.toBeNull()
  if (reading === null) return

  // Survivor conditions (Req 6.3, 14.1).
  expect(Number.isInteger(c.lineNo)).toBe(true)
  expect(c.lineNo).toBeGreaterThanOrEqual(0)
  expect(c.lineNo).toBeLessThanOrEqual(MAX_LINE_NO)
  expect(/^[0-9]/.test(c.text)).toBe(false)
  expect(dialect.checksum(c.lineNo, c.text)).toBe(c.code)
  expect(lintOk(c.text)).toBe(true)
  expect(c.lintOk).toBe(true)
  expect(c.edits).toBeLessThanOrEqual(maxEdits)
  expect(c.edits).toBeLessThanOrEqual(Math.max(line.stats.completeLevel, 0))

  // Differs from the reading only at alternatives (Req 6.4). `String(lineNo)`
  // spells the line-number field exactly because it has no leading zero.
  const changed = new Map<number, string>()
  checkField(reading.lineNoPositions, String(c.lineNo), changed)
  checkField(reading.textPositions, c.text, changed)
  checkField(reading.codePositions, c.code, changed)

  // `changes` lists exactly the changed positions, and `edits` counts them.
  expect(c.edits).toBe(c.changes.length)
  expect(c.edits).toBe(changed.size)
  const byIndex = new Map(
    [
      ...reading.lineNoPositions,
      ...reading.textPositions,
      ...reading.codePositions,
    ].map(p => [p.rawIndex, p]),
  )
  for (const change of c.changes) {
    const p = byIndex.get(change.rawIndex)
    expect(p).toBeDefined()
    expect(change.kind).toBe(p?.kind)
    expect(change.from).toBe(p?.read)
    expect(change.to).toBe(changed.get(change.rawIndex))
  }
  expect(new Set(c.changes.map(ch => ch.rawIndex)).size).toBe(changed.size)
}

const isLive = (c: RepairCandidate): boolean => !c.demoted && c.orderOk

describe('Property 1: Search soundness', () => {
  it('every search candidate is a Survivor and every auto VERIFIED line has one best live candidate', () => {
    let candidatesSeen = 0
    let autoSeen = 0
    fc.assert(
      fc.property(
        fc.array(rawLine, { minLength: 1, maxLength: 4 }),
        options,
        (lines, opts) => {
          const page = repairPage(lines, dialect, opts)
          const maxEdits = opts.maxEdits ?? 0
          for (const line of page.lines) {
            const search = line.candidates.filter(c => c.origin === 'search')
            expect(search.length).toBe(line.candidates.length)
            for (const c of search) checkCandidate(line, c, maxEdits)
            candidatesSeen += search.length

            // Req 7.1: ranked order.
            line.candidates.forEach((c, i) => {
              const previous = line.candidates[i - 1]
              if (previous !== undefined)
                expect(rankOrder(previous, c)).toBeLessThanOrEqual(0)
            })

            // Req 9.6: an auto VERIFIED line has one best live candidate.
            if (line.status === 'VERIFIED' && line.resolution === 'auto') {
              autoSeen++
              const { chosen } = line
              expect(chosen).toBeDefined()
              if (chosen === undefined) continue
              expect(line.candidates).toContain(chosen)
              expect(isLive(chosen)).toBe(true)
              const live = line.candidates.filter(isLive)
              const best = Math.min(...live.map(c => c.edits))
              expect(chosen.edits).toBe(best)
              expect(live.filter(c => c.edits === best)).toEqual([chosen])
              expect(line.note.bestLiveEdits).toBe(best)
              expect(line.note.bestLiveCount).toBe(1)
            }
          }
        },
      ),
      { numRuns: NUM_RUNS },
    )
    // Guard against generators that never reach a candidate or an auto line.
    expect(candidatesSeen).toBeGreaterThan(0)
    expect(autoSeen).toBeGreaterThan(0)
  })
})
