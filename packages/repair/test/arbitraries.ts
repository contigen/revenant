/**
 * Shared fast-check arbitraries for the repair-loop property tests
 * (tasks.md 3.4; Req 14.9).
 *
 * - {@link truthfulLine}: a line whose code is the dialect checksum of its
 *   line number and text, and whose text passes `lintOk`, does not start with
 *   a digit and has no leading or trailing space.
 * - {@link confusedLine}: a truthful line formatted with `formatRawLine`, with
 *   `e` confusion-map substitutions at distinct positions.
 * - {@link optionSets}: small pages of per-line line-number option sets.
 *
 * Text is built from statement templates (in the spirit of `safeLine` in
 * `packages/core/test/arbitraries.ts`) so most draws pass lint; `lintOk`
 * remains the final filter.
 */
import fc from 'fast-check'
import { lintOk, type DialectPlugin } from '@revenant/core'
import { computeC64Proofreader2 } from '@revenant/dialects'
import { formatRawLine, type RawLine } from '../src/split.ts'

/** A line as printed: line number, text and checksum code. */
export interface TruthLine {
  readonly lineNo: number
  readonly text: string
  readonly code: string
}

/** A truthful line read back with confusion-map substitutions. */
export interface ConfusedLine {
  readonly truth: TruthLine
  readonly raw: RawLine
  /** Indices into `raw.text` that were substituted, ascending. */
  readonly changedIndices: readonly number[]
}

/** Longest generated text, well inside the 79-column Typesetter row. */
export const MAX_TEXT_LENGTH = 60

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

/** A variable name: one letter, optionally followed by one digit. */
const varName: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom(...LETTERS),
    fc.option(fc.integer({ min: 0, max: 9 }), { nil: undefined }),
  )
  .map(([letter, digit]) =>
    digit === undefined ? letter : `${letter}${digit}`,
  )

const num: fc.Arbitrary<string> = fc.integer({ min: 0, max: 65535 }).map(String)

/** Quoted or REM payload: uppercase letters, digits and punctuation, no `"`. */
const payload: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom(...`${LETTERS}0123456789 .,;:!-*/`),
  maxLength: 12,
})

/** One BASIC V2 statement from a fixed set of shapes. */
const statement: fc.Arbitrary<string> = fc.oneof(
  payload.map(p => `PRINT "${p}"`),
  fc.tuple(varName, num).map(([v, n]) => `${v}=${n}`),
  fc.tuple(varName, varName, num).map(([a, b, n]) => `${a}=${b}+${n}`),
  num.map(n => `GOTO ${n}`),
  num.map(n => `GOSUB ${n}`),
  fc.tuple(num, num).map(([a, b]) => `POKE ${a},${b}`),
  fc.tuple(varName, num, num).map(([v, n, t]) => `IF ${v}=${n} THEN ${t}`),
  fc.tuple(varName, num, num).map(([v, a, b]) => `FOR ${v}=${a} TO ${b}`),
  varName.map(v => `NEXT ${v}`),
  num.map(n => `PRINT CHR$(${n})`),
  fc
    .array(num, { minLength: 1, maxLength: 4 })
    .map(ns => `DATA ${ns.join(',')}`),
  payload.map(p => `REM ${p}`),
)

/** Program text: one to three statements joined by `:`. */
export const programText: fc.Arbitrary<string> = fc
  .array(statement, { minLength: 1, maxLength: 3 })
  .map(statements => statements.join(':'))
  .filter(
    text =>
      text.length <= MAX_TEXT_LENGTH &&
      text === text.trim() &&
      !/^[0-9]/.test(text) &&
      lintOk(text),
  )

/** A line whose code is the dialect's checksum of its line number and text. */
export function truthfulLine(
  dialect: DialectPlugin = computeC64Proofreader2,
): fc.Arbitrary<TruthLine> {
  return fc
    .tuple(fc.integer({ min: 0, max: 63999 }), programText)
    .map(([lineNo, text]) => ({
      lineNo,
      text,
      code: dialect.checksum(lineNo, text),
    }))
}

/** Single-code-unit confusion-map members for `ch`. */
function membersOf(dialect: DialectPlugin, ch: string): readonly string[] {
  if (!Object.hasOwn(dialect.confusionSets, ch)) return []
  return (dialect.confusionSets[ch] ?? []).filter(m => m.length === 1)
}

/**
 * A truthful line formatted with `formatRawLine`, then misread at exactly `e`
 * distinct positions, each replaced by a member of its confusion-map entry.
 * Lines with fewer than `e` substitutable positions are skipped.
 */
export function confusedLine(
  e: number,
  dialect: DialectPlugin = computeC64Proofreader2,
): fc.Arbitrary<ConfusedLine> {
  return truthfulLine(dialect)
    .map(truth => {
      const typed = formatRawLine(truth)
      const eligible = typed
        .split('')
        .map((ch, i) => ({ i, members: membersOf(dialect, ch) }))
        .filter(p => p.members.length > 0)
      return { truth, typed, eligible }
    })
    .filter(({ eligible }) => eligible.length >= e)
    .chain(({ truth, typed, eligible }) =>
      fc
        .tuple(
          fc.subarray(eligible, { minLength: e, maxLength: e }),
          fc.array(fc.nat(), { minLength: e, maxLength: e }),
        )
        .map(([picked, choices]) => {
          const chars = typed.split('')
          picked.forEach((p, k) => {
            chars[p.i] = p.members[(choices[k] ?? 0) % p.members.length] ?? ''
          })
          return {
            truth,
            raw: { text: chars.join('') },
            changedIndices: picked.map(p => p.i),
          }
        }),
    )
}

/** Line numbers used by {@link optionSets}; a small range forces collisions. */
export const OPTION_MAX = 15

/**
 * A small page of per-line option sets: up to 6 lines, each with 0–3
 * candidate line numbers in 0..{@link OPTION_MAX} (an empty set stands for a
 * line with no candidate or an excluded line).
 */
export const optionSets: fc.Arbitrary<number[][]> = fc.array(
  fc.uniqueArray(fc.integer({ min: 0, max: OPTION_MAX }), { maxLength: 3 }),
  { maxLength: 6 },
)
