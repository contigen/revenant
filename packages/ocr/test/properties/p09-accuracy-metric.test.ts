// Feature: ocr-adapters, Property 9: Accuracy metric identity and bounds.
// For any list of truth lines (line number, `lintOk` text, the Dialect's
// checksum as code), comparing their own Row_Strings with them and with
// `repairPage` of those Row_Strings reports every truth line paired and
// exact, every line `VERIFIED` with the truth, and a character error rate of
// 0 before and after repair; and for any lists of OCR lines and truth lines,
// `paired + unpairedTruth` equals the truth count, `paired + unpairedOcr`
// equals the OCR count, `0 ≤ exact ≤ paired`, the six `after` counts add up
// to the truth count, every error rate is at least 0, and, when no OCR line
// has an empty Row_String (no Listing_Row does), the before rate is 0
// exactly when every truth line is paired and exact and no OCR line is
// unpaired.
//
// **Validates: Requirements 14.2, 14.3, 14.4, 15.9**
// - 14.2: the alignment pairs or leaves unpaired every line once, and its
//   cost (`charErrors`) is at most the cost of leaving every line unpaired,
//   because the alignment has minimum cost.
// - 14.3: the before counts add up, `truthChars` is the summed truth
//   Row_String length and the rate is `charErrors / truthChars`.
// - 14.4: the six after categories count every truth line once.
// - 15.9: the property itself.
//
// Precondition: every generated OCR line holds a non-whitespace character.
// A blank OCR line has an empty Row_String, so leaving it unpaired costs 0
// and the "rate 0 exactly when" clause would not hold. `selectRows` never
// returns a blank Listing_Row (it needs a line number and another token), so
// the precondition matches every input `compareWithTruth` gets in use.
//
// Each case is also compared twice and the reports deep-equal (Req 14.5).
//
// OCR lines are derived from the truth Row_Strings (kept, re-spaced, edited
// once or dropped) with junk lines inserted, or are junk only. All text is
// generated in memory; none is a magazine listing.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { computeC64Proofreader2 as dialect } from '@revenant/dialects'
import { repairPage } from '@revenant/repair'
import {
  compareWithTruth,
  rowString,
  type TruthLine,
} from '../../src/accuracy.ts'
import type { OcrLine } from '../../src/types.ts'
import { linesFor, ocrText, TOKEN_CHARS, truthLines } from '../arbitraries.ts'

const NUM_RUNS = 150

/** OCR text with at least one non-whitespace character (the precondition). */
const nonBlankText: fc.Arbitrary<string> = ocrText.filter(t => t.trim() !== '')

const whitespaceRun = (minLength: number): fc.Arbitrary<string> =>
  fc.string({ unit: fc.constantFrom(' ', '\t'), minLength, maxLength: 3 })

/** What becomes of one truth line in the OCR output. */
type Op =
  | { readonly kind: 'keep' }
  | {
      readonly kind: 'pad'
      readonly lead: string
      readonly gap: string
      readonly trail: string
    }
  | {
      readonly kind: 'sub' | 'del' | 'ins'
      readonly at: number
      readonly ch: string
    }
  | { readonly kind: 'drop' }

const op: fc.Arbitrary<Op> = fc.oneof(
  fc.constant<Op>({ kind: 'keep' }),
  fc
    .record({
      lead: whitespaceRun(0),
      gap: whitespaceRun(1),
      trail: whitespaceRun(0),
    })
    .map((p): Op => ({ kind: 'pad', ...p })),
  fc
    .record({
      kind: fc.constantFrom('sub' as const, 'del' as const, 'ins' as const),
      at: fc.nat(),
      ch: fc.constantFrom(...TOKEN_CHARS),
    })
    .map((p): Op => p),
  fc.constant<Op>({ kind: 'drop' }),
)

/**
 * The OCR text for a truth Row_String under `o`, or `null` when dropped.
 * Edits use only non-whitespace characters and a Row_String has at least
 * four characters, so the result stays non-blank.
 */
function apply(row: string, o: Op): string | null {
  switch (o.kind) {
    case 'keep':
      return row
    case 'pad': {
      // Same Row_String: trimmed ends, the gap before the code is one space.
      const cut = row.lastIndexOf(' ')
      return o.lead + row.slice(0, cut) + o.gap + row.slice(cut + 1) + o.trail
    }
    case 'sub': {
      const i = o.at % row.length
      return row.slice(0, i) + o.ch + row.slice(i + 1)
    }
    case 'del': {
      const i = o.at % row.length
      return row.slice(0, i) + row.slice(i + 1)
    }
    case 'ins': {
      const i = o.at % (row.length + 1)
      return row.slice(0, i) + o.ch + row.slice(i)
    }
    case 'drop':
      return null
  }
}

interface Case {
  readonly truth: TruthLine[]
  readonly lines: OcrLine[]
}

/** Truth lines and OCR lines derived from them, with junk lines inserted. */
const derivedCase: fc.Arbitrary<Case> = truthLines(dialect).chain(truth =>
  fc
    .tuple(
      fc.array(op, { minLength: truth.length, maxLength: truth.length }),
      fc.array(fc.tuple(fc.nat(), nonBlankText), { maxLength: 3 }),
    )
    .chain(([ops, extras]) => {
      const texts = truth
        .map((line, i) => apply(rowString(line), ops[i]!))
        .filter((t): t is string => t !== null)
      for (const [at, text] of extras) {
        texts.splice(at % (texts.length + 1), 0, text)
      }
      return linesFor(texts).map(lines => ({ truth, lines }))
    }),
)

/** Truth lines and unrelated non-blank OCR lines. */
const junkCase: fc.Arbitrary<Case> = fc
  .tuple(truthLines(dialect), fc.array(nonBlankText, { maxLength: 8 }))
  .chain(([truth, texts]) => linesFor(texts).map(lines => ({ truth, lines })))

/** Truth lines and OCR lines that are exactly their Row_Strings. */
const identityCase: fc.Arbitrary<Case> = truthLines(dialect).chain(truth =>
  linesFor(truth.map(line => rowString(line))).map(lines => ({ truth, lines })),
)

describe('Property 9: accuracy metric identity and bounds', () => {
  it('reports every line exact and VERIFIED with the truth, and a rate of 0, for the truth Row_Strings', () => {
    fc.assert(
      fc.property(identityCase, ({ truth, lines }) => {
        const n = truth.length
        const repair = repairPage(lines, dialect)
        const report = compareWithTruth(lines, truth, repair)

        expect(report.truthLines).toBe(n)
        expect(report.paired).toBe(n)
        expect(report.unpairedTruth).toBe(0)
        expect(report.unpairedOcr).toBe(0)
        expect(report.before.exact).toBe(n)
        expect(report.before.charErrors).toBe(0)
        expect(report.before.cer).toBe(0)
        expect(report.after).toEqual({
          verifiedTruth: n,
          verifiedOther: 0,
          ambiguousTruth: 0,
          ambiguousNoTruth: 0,
          unresolved: 0,
          unpaired: 0,
          charErrors: 0,
          cer: 0,
        })
        expect(compareWithTruth(lines, truth, repair)).toEqual(report)
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('keeps the counts consistent and the rates within their bounds for any lines', () => {
    fc.assert(
      fc.property(fc.oneof(derivedCase, junkCase), ({ truth, lines }) => {
        const m = truth.length
        const n = lines.length
        const repair = repairPage(lines, dialect)
        const report = compareWithTruth(lines, truth, repair)
        const { before, after } = report

        expect(report.truthLines).toBe(m)
        expect(report.paired + report.unpairedTruth).toBe(m)
        expect(report.paired + report.unpairedOcr).toBe(n)
        expect(before.exact).toBeGreaterThanOrEqual(0)
        expect(before.exact).toBeLessThanOrEqual(report.paired)

        const truthChars = truth.reduce((s, l) => s + rowString(l).length, 0)
        const ocrChars = lines.reduce((s, l) => s + rowString(l).length, 0)
        expect(before.truthChars).toBe(truthChars)
        expect(before.charErrors).toBeGreaterThanOrEqual(0)
        // Minimum cost: never worse than leaving every line unpaired.
        expect(before.charErrors).toBeLessThanOrEqual(ocrChars + truthChars)
        expect(before.cer).toBeGreaterThanOrEqual(0)
        if (truthChars > 0) {
          expect(before.cer).toBe(before.charErrors / truthChars)
        }
        const perfect =
          report.paired === m &&
          before.exact === report.paired &&
          report.unpairedOcr === 0
        expect(before.cer === 0).toBe(perfect)

        expect(after).toBeDefined()
        const a = after!
        expect(
          a.verifiedTruth +
            a.verifiedOther +
            a.ambiguousTruth +
            a.ambiguousNoTruth +
            a.unresolved +
            a.unpaired,
        ).toBe(m)
        expect(a.charErrors).toBeGreaterThanOrEqual(0)
        expect(a.cer).toBeGreaterThanOrEqual(0)

        expect(compareWithTruth(lines, truth, repair)).toEqual(report)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})
