// Feature: repair-loop, Property 2: Minimal repair and brute-force agreement.
// For all short Raw_Lines (few uncertain positions), the set of search
// candidates equals the Survivors found by brute-force enumeration of all
// Assignments up to the Complete_Level using `dialect.checksum`; no Survivor
// exists below the Best_Level; and the candidates and stats are deep-equal
// whether or not the dialect provides a Linear_Checksum.
//
// **Validates: Requirements 6.1, 6.2, 6.3, 8.3, 8.6, 14.2**
// - 6.1: levels are searched in Edit_Count order (candidates come out with
//   non-decreasing `edits`, and the Best_Level is the brute-force minimum).
// - 6.2: the search completes the Best_Level and the level after it, then
//   stops (Complete_Level = min(Best_Level + 1, maxEdits)).
// - 6.3: the candidates are exactly the Survivors at or below the
//   Complete_Level.
// - 8.3: every candidate's code is also `codeOf(analyse(...).total)`.
// - 8.6: without a Linear_Checksum the search result is deep-equal.
// - 14.2: the brute-force agreement itself.
//
// The brute-force enumerator below is independent of `search.ts`: it walks
// the cartesian product of every position's choices (the character read, or
// one of its alternatives; a forced position must change), prunes only on
// Edit_Count, and applies the Survivor rules with `dialect.checksum` and
// `lintOk` directly. Readings are kept small (at most MAX_UNCERTAIN
// uncertain positions, maxEdits at most 3) so it stays cheap. The search is
// uncapped. All text is generated; none is a magazine listing.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { lintOk, type DialectPlugin } from '@revenant/core'
import { computeC64Proofreader2 as dialect } from '@revenant/dialects'
import {
  searchLine,
  type Change,
  type SearchCandidate,
  type SearchResult,
} from '../../src/search.ts'
import { splitRawLine, type Position, type Reading } from '../../src/split.ts'
import { confusedLine } from '../arbitraries.ts'

const NUM_RUNS = 200

/** Uncapped: far above any brute-force level count here. */
const UNCAPPED = 10_000_000

/** Most uncertain positions a generated Reading may have. */
const MAX_UNCERTAIN = 12

const MAX_LINE_NO = 63999

/** The same dialect with the fast path removed (Req 8.6). */
const slowDialect: DialectPlugin = { ...dialect, linearChecksum: undefined }

const isUncertain = (p: Position): boolean =>
  p.forced || p.alternatives.length > 0

function uncertainCount(reading: Reading): number {
  return [
    ...reading.lineNoPositions,
    ...reading.textPositions,
    ...reading.codePositions,
  ].filter(isUncertain).length
}

/** Brute-force tallies per Edit_Count. */
interface BruteForce {
  readonly survivors: SearchCandidate[]
  /** Assignments that passed the line-number and leading-digit rules. */
  readonly evaluated: number[]
  /** Checksum matches whose text failed `lintOk`. */
  readonly lintRejected: number[]
}

/**
 * Enumerates every Assignment with an Edit_Count of `maxEdits` or less and
 * applies the Survivor rules with `dialect.checksum` and `lintOk`.
 */
function bruteForce(
  reading: Reading,
  d: DialectPlugin,
  maxEdits: number,
): BruteForce {
  const positions = [
    ...reading.lineNoPositions,
    ...reading.textPositions,
    ...reading.codePositions,
  ].sort((a, b) => a.rawIndex - b.rawIndex)
  const out: BruteForce = {
    survivors: [],
    evaluated: new Array<number>(maxEdits + 1).fill(0),
    lintRejected: new Array<number>(maxEdits + 1).fill(0),
  }
  const chosen: string[] = []

  const leaf = (): void => {
    const field = (kind: Position['kind']): string =>
      positions.map((p, i) => (p.kind === kind ? chosen[i] : '')).join('')
    const lineNoText = field('lineNo')
    const text = field('text')
    const code = field('code')
    if (lineNoText.length > 1 && lineNoText.startsWith('0')) return
    const lineNo = Number(lineNoText)
    if (lineNo > MAX_LINE_NO) return
    if (/^[0-9]/.test(text)) return
    const changes: Change[] = []
    positions.forEach((p, i) => {
      const to = chosen[i] ?? ''
      if (to !== p.read) {
        changes.push({ rawIndex: p.rawIndex, from: p.read, to, kind: p.kind })
      }
    })
    const edits = changes.length
    out.evaluated[edits] = (out.evaluated[edits] ?? 0) + 1
    if (d.checksum(lineNo, text) !== code) return
    if (!lintOk(text)) {
      out.lintRejected[edits] = (out.lintRejected[edits] ?? 0) + 1
      return
    }
    out.survivors.push({ lineNo, text, code, edits, changes })
  }

  const walk = (i: number, edits: number): void => {
    if (edits > maxEdits) return
    const p = positions[i]
    if (p === undefined) {
      leaf()
      return
    }
    if (!p.forced) {
      chosen[i] = p.read
      walk(i + 1, edits)
    }
    for (const alt of p.alternatives) {
      chosen[i] = alt
      walk(i + 1, edits + 1)
    }
  }
  walk(0, 0)
  return out
}

const keyOf = (c: SearchCandidate): string => JSON.stringify(c)
const sorted = (cs: readonly SearchCandidate[]): SearchCandidate[] =>
  [...cs].sort((a, b) =>
    keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : 0,
  )
const sumTo = (counts: readonly number[], level: number): number =>
  counts.slice(0, level + 1).reduce((a, b) => a + b, 0)

/** Characters for hand-rolled short lines: confusable, structural, forced. */
const LINE_NO_CHARS = '0123456789OoIlSBZ'
const TEXT_CHARS = 'A0O1I5S8B2Z6G7DQ,.;:"\' =|lo+'
const CODE_CHARS = `${dialect.codeAlphabet}0852I6`

/**
 * A short Raw_Line built character by character: a 1–5 character line
 * number, a 0–6 character text and a 2-character code, all drawn from pools
 * rich in confusion-map members (and `|`, a forced text position). Most of
 * these lines have no Survivor, which checks the no-match path.
 */
const shortRaw: fc.Arbitrary<string> = fc
  .tuple(
    fc.string({
      unit: fc.constantFrom(...LINE_NO_CHARS),
      minLength: 1,
      maxLength: 5,
    }),
    fc.string({ unit: fc.constantFrom(...TEXT_CHARS), maxLength: 6 }),
    fc.string({
      unit: fc.constantFrom(...CODE_CHARS),
      minLength: 2,
      maxLength: 2,
    }),
  )
  .map(([n, t, c]) => (t.trim() === '' ? `${n} ${c}` : `${n} ${t.trim()} ${c}`))

/** Truthful lines misread at 0–3 confusion-map positions (many Survivors). */
const confusedRaw: fc.Arbitrary<string> = fc
  .integer({ min: 0, max: 3 })
  .chain(e => confusedLine(e))
  .map(line => line.raw.text)

/** A small Reading: splits cleanly and has few uncertain positions. */
const smallReading: fc.Arbitrary<Reading> = fc
  .oneof(
    { weight: 3, arbitrary: confusedRaw },
    { weight: 1, arbitrary: shortRaw },
  )
  .map(text => splitRawLine({ text }, dialect))
  .filter(
    result => result.ok && uncertainCount(result.reading) <= MAX_UNCERTAIN,
  )
  .map(result => {
    if (!result.ok) throw new Error('unreachable: filtered')
    return result.reading
  })

describe('Property 2: Minimal repair and brute-force agreement', () => {
  it('search equals brute force up to the Complete_Level, with and without linearChecksum', () => {
    let withSurvivor = 0
    fc.assert(
      fc.property(
        smallReading,
        fc.integer({ min: 0, max: 3 }),
        (reading, maxEdits) => {
          const fast: SearchResult = searchLine(
            reading,
            dialect,
            maxEdits,
            UNCAPPED,
          )
          const slow: SearchResult = searchLine(
            reading,
            slowDialect,
            maxEdits,
            UNCAPPED,
          )

          // Req 8.6: the fast path changes nothing.
          expect(fast).toEqual(slow)

          const brute = bruteForce(reading, dialect, maxEdits)
          const minEdits = brute.survivors.reduce<number | null>(
            (m, s) => (m === null || s.edits < m ? s.edits : m),
            null,
          )
          const completeLevel =
            minEdits === null ? maxEdits : Math.min(minEdits + 1, maxEdits)
          if (minEdits !== null) withSurvivor++

          // Req 6.1, 6.2, 14.2: no Survivor below the Best_Level; the search
          // completes exactly the Best_Level and the level after it.
          expect(fast.stats.bestLevel).toBe(minEdits)
          expect(fast.stats.completeLevel).toBe(completeLevel)
          expect(fast.stats.capped).toBe(false)
          expect(fast.stats.evaluations).toBe(
            sumTo(brute.evaluated, completeLevel),
          )
          expect(fast.stats.lintRejected).toBe(
            sumTo(brute.lintRejected, completeLevel),
          )

          // Req 6.3, 14.2: the candidates are exactly the brute-force
          // Survivors at or below the Complete_Level (compared as sets).
          const expected = brute.survivors.filter(s => s.edits <= completeLevel)
          expect(new Set(fast.candidates.map(keyOf)).size).toBe(
            fast.candidates.length,
          )
          expect(sorted(fast.candidates)).toEqual(sorted(expected))

          // Req 6.1: levels in Edit_Count order.
          fast.candidates.forEach((c, i) => {
            const previous = fast.candidates[i - 1]
            if (previous !== undefined)
              expect(c.edits).toBeGreaterThanOrEqual(previous.edits)
          })

          // Req 8.3: the Linear_Checksum agrees with `checksum` on every
          // candidate.
          const linear = dialect.linearChecksum
          expect(linear).toBeDefined()
          if (linear === undefined) return
          for (const c of fast.candidates) {
            expect(linear.codeOf(linear.analyse(c.lineNo, c.text).total)).toBe(
              c.code,
            )
          }
        },
      ),
      { numRuns: NUM_RUNS },
    )
    // Guard against a generator that never reaches a match.
    expect(withSurvivor).toBeGreaterThan(0)
  })
})
